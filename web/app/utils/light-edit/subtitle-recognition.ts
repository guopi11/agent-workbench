/**
 * 轻加工 V4 · 识别字幕（SUB-01 ~ SUB-07）的纯逻辑：分批调用识别接口、合并结果、字幕默认样式。
 * 不读写编辑器状态；生成字幕片段、撤销等由 index.vue 负责。
 *
 * 接口：异步任务。POST /putin/subtitle/task/submit 提交拿任务号 → GET /putin/subtitle/task/get 每 2 秒轮询，
 * 任务 status=done 后停止（原实现调同步接口 /putin/subtitle/recognize，后端已删除）。
 * 提交接口 data 里带了片段结果（item / items，命中缓存）时直接采用，整批都有结果就不再轮询。
 * - 单次最多 20 个片段、总时长不超过 5 分钟 → 前端分批，每批一个任务；单个片段超过 5 分钟时切成多段识别再拼回；
 * - 跨片段边界的台词后端已按「超过一半才保留并截到边界」处理，前端不再过滤。
 */
// 新项目：接口类型取自共用契约 shared/lightedit.ts；请求函数由调用方注入（真实接口 / 本地 mock），
// 原版直接 import '@/service/api/tool/highlight' 的 fetchSubmitSubtitleTask / fetchGetSubtitleTask（返回 { data, error }）
import { SUBTITLE_LIMITS } from '../../../shared/lightedit';
import type {
  SubtitleItemResult,
  SubtitleItemStatus,
  SubtitleSentence,
  SubtitleSubmitItem,
  SubtitleSubmitReq,
  SubtitleTaskResp
} from '../../../shared/lightedit';

const SUBTITLE_RECOGNIZE_MAX_ITEMS = SUBTITLE_LIMITS.maxItems;
const SUBTITLE_RECOGNIZE_MAX_TOTAL_MS = SUBTITLE_LIMITS.maxTotalMs;
type SubtitleRecognizeBizType = 'recreate';
type SubtitleRecognizeItem = SubtitleSubmitItem;
type SubtitleRecognizeResultItem = SubtitleItemResult;
type SubtitleRecognizeSentence = SubtitleSentence;
type SubtitleRecognizeStatus = SubtitleItemStatus;
type SubtitleRecognizeTaskItem = SubtitleItemResult;
type SubtitleRecognizeTaskStatus = SubtitleTaskResp['status'];

/** 请求函数（与原版 flat 模式一致：返回 { data, error }，不抛错） */
export interface SubtitleApi {
  submit: (req: SubtitleSubmitReq, opts: { signal: AbortSignal }) => Promise<{ data: (SubtitleTaskResp & { item?: SubtitleItemResult[] }) | null; error: unknown }>
  get: (taskNo: string, opts: { signal: AbortSignal }) => Promise<{ data: SubtitleTaskResp | null; error: unknown }>
}

/** 字幕默认样式（SUB-06）：Arial、字号 15、加粗、白字、黑色描边 1、居中 */
export const SUBTITLE_STYLE = {
  /**
   * Arial：现有字体表里只有 Arial-Bold（ARIALBD）。它不在火山内置字体内，提交时按自研 PNG 烘焙，
   * 预览与成片一致；字号、描边单位沿用文字的 480px 基准口径（Q-08 待评审确认）。
   */
  font: 'ARIALBD',
  fontSize: 15,
  fontColor: '#FFFFFF',
  bold: true,
  align: 'Center' as const,
  strokeColor: '#000000',
  strokeWidth: 1
};

/**
 * 字幕默认位置：画面下方，框的上边距画面顶部 70%，宽 80% 水平居中（锚点口径 Q-08 待确认）。
 * 验收：原来 78% 偏低（两行字幕贴近底部安全线），参考主流短剧字幕位置上移到 70%。原值：y: 78
 */
export const SUBTITLE_REGION = { x: 10, y: 70, w: 80 };

/** 待识别的视频片段（时间为源视频内的毫秒，即入点 / 出点） */
export type SubtitleRecognizeTarget = SubtitleRecognizeItem;

/** 一个片段的识别结果；sentences 的时间相对该片段起点（毫秒） */
export interface SegmentSubtitleResult {
  status: SubtitleRecognizeStatus;
  sentences: SubtitleRecognizeSentence[];
  errorMessage: string | null;
}

/** 一次识别的结果 */
export interface SubtitleRecognizeOutcome {
  /** 页面卸载等原因中止，调用方不应再写状态 */
  aborted: boolean;
  /** 按片段 key 的结果；整批请求失败（参数不合法、服务不可用）的片段记为 failed */
  results: Map<string, SegmentSubtitleResult>;
  /** 是否有整批请求失败（失败原因已由全局请求拦截器提示，调用方不要重复提示） */
  requestFailed: boolean;
}

/** 一句台词（时间为源视频内的秒数） */
export interface SourceCue {
  start: number;
  end: number;
  text: string;
}

/** 识别结果（相对请求时的片段起点，毫秒）→ 源视频内的秒数 */
export function toSourceCues(sentences: SubtitleRecognizeSentence[], requestStartMs: number): SourceCue[] {
  return sentences.map(sentence => ({
    start: (requestStartMs + sentence.startMs) / 1000,
    end: (requestStartMs + sentence.endMs) / 1000,
    text: sentence.text
  }));
}

/**
 * 按片段现在的入点 / 出点截取台词。
 * 后端已按请求时的区间处理过边界；识别期间用户可能裁剪了片段，这里按同一规则（SUB-05）再截一次：
 * 片段内时长超过一半才保留并截到边界，恰好一半不保留。区间没变时结果与后端一致。
 */
export function cutCuesForRange(cues: SourceCue[], rangeStart: number, rangeEnd: number): SourceCue[] {
  const result: SourceCue[] = [];
  for (const cue of cues) {
    const cueDuration = cue.end - cue.start;
    const start = Math.max(cue.start, rangeStart);
    const end = Math.min(cue.end, rangeEnd);
    // 区间没变时句子都在片段内，片段内时长等于句子时长，必然保留
    if (cue.text && cueDuration > 0 && end - start > cueDuration / 2) result.push({ ...cue, start, end });
  }
  return result;
}

// ─── 识别结果整理（验收问题：英文剧出现中文、相邻字幕重叠、字幕出现三行） ─────────────

/** 中日韩文字（汉字、假名、谚文） */
const CJK_CHAR_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/g;
/** 拉丁字母（含带重音的西欧字母） */
const LATIN_CHAR_RE = /[A-Za-z\u00C0-\u024F]/g;

function countMatches(text: string, re: RegExp) {
  return text.match(re)?.length ?? 0;
}

/**
 * 按整批台词推断剧的文字体系，去掉与之不符的内容。
 *
 * 英文剧字幕里会冒出中文，没台词的地方（背景音、静音）也会冒出「西西」这类中文——识别模型的误识别。
 * 前端拿不到剧的语言字段，这里按整批台词里的字母数判定：拉丁字母是中日韩文字的 3 倍以上视为西文剧，
 * 去掉句子里的中日韩文字，去掉后没有字母的句子整句丢弃。中日韩剧不处理（台词里夹英文很正常）。
 * 语种以后端按剧判定为准，这里只是兜底过滤。
 *
 * @param groups 按视频片段分组的台词，返回同样分组的结果
 */
export function filterCuesByDominantScript(groups: SourceCue[][]): SourceCue[][] {
  let latin = 0;
  let cjk = 0;
  groups.forEach(cues =>
    cues.forEach(cue => {
      latin += countMatches(cue.text, LATIN_CHAR_RE);
      cjk += countMatches(cue.text, CJK_CHAR_RE);
    })
  );
  if (latin === 0 || latin < cjk * 3) return groups;
  return groups.map(cues =>
    cues.flatMap(cue => {
      if (countMatches(cue.text, CJK_CHAR_RE) === 0) return [cue];
      const text = cue.text.replace(CJK_CHAR_RE, '').replace(/\s+/g, ' ').trim();
      return countMatches(text, LATIN_CHAR_RE) > 0 ? [{ ...cue, text }] : [];
    })
  );
}

/** 一句字幕最短保留时长（秒）：修剪重叠后短于它的不保留 */
const MIN_CUE_SEC = 0.2;

/**
 * 去掉相邻台词的时间重叠：识别结果里前一句的结束可能晚于后一句的开始，两句会在衔接处同时显示、上下叠在一起。
 * 后一句开始时前一句提前结束；两句几乎同时开始（相差不到 0.2 秒）时后一句顺延到前一句结束。
 */
export function resolveCueOverlaps(cues: SourceCue[]): SourceCue[] {
  const result: SourceCue[] = [];
  [...cues]
    .sort((a, b) => a.start - b.start)
    .forEach(cue => {
      const prev = result[result.length - 1];
      let { start } = cue;
      if (prev && start < prev.end) {
        if (start - prev.start >= MIN_CUE_SEC) prev.end = start;
        else start = prev.end;
      }
      if (cue.end - start >= MIN_CUE_SEC) result.push({ ...cue, start });
    });
  return result;
}

/**
 * 按 CSS「pre-wrap + overflow-wrap: break-word」的规则估算一段文字折成几行（与预览、PNG 烘焙同一规则）：
 * 优先在空格处折行，单个词比整行还宽才在词内断开；没有空格的中日韩文字逐字折行。
 * @param measure 量一行文字的宽度（与 maxWidth 同一单位）
 */
export function countWrappedLines(text: string, maxWidth: number, measure: (line: string) => number): number {
  if (!text) return 0;
  let lines = 0;
  for (const para of text.split('\n')) {
    lines += 1;
    let line = '';
    for (const token of para.match(/\s+|\S+/g) || []) {
      const candidate = `${line}${token}`;
      if (measure(candidate.trimEnd()) <= maxWidth) {
        line = candidate;
      } else if (/^\s+$/.test(token)) {
        // 折行处的空格不带到下一行
        if (line.trim()) lines += 1;
        line = '';
      } else {
        if (line.trim()) lines += 1;
        line = '';
        for (const ch of Array.from(token)) {
          if (line && measure(`${line}${ch}`) > maxWidth) {
            lines += 1;
            line = ch;
          } else {
            line = `${line}${ch}`;
          }
        }
      }
    }
  }
  return lines;
}

/**
 * 超过 maxLines 行的台词拆成几条连续的字幕：按词（中日韩文字按字）依次装，装到再多一个词就超行时另起一条，
 * 时间按各条字数占比分配。验收：字幕最多两行，需要三行时另切一段。
 * @param countLines 返回一段文字在字幕框里折成几行
 */
export function splitCueByLines(cue: SourceCue, countLines: (text: string) => number, maxLines = 2): SourceCue[] {
  if (countLines(cue.text) <= maxLines) return [cue];
  const hasSpace = /\s/.test(cue.text.trim());
  const tokens = hasSpace ? cue.text.trim().split(/\s+/) : Array.from(cue.text.trim());
  const joiner = hasSpace ? ' ' : '';
  const chunks: string[] = [];
  let current = '';
  tokens.forEach(token => {
    const candidate = current ? `${current}${joiner}${token}` : token;
    if (current && countLines(candidate) > maxLines) {
      chunks.push(current);
      current = token;
    } else {
      current = candidate;
    }
  });
  if (current) chunks.push(current);
  if (chunks.length <= 1) return [cue];

  const totalChars = chunks.reduce((sum, chunk) => sum + chunk.length, 0) || 1;
  const duration = cue.end - cue.start;
  const result: SourceCue[] = [];
  let start = cue.start;
  chunks.forEach((text, index) => {
    const end = index === chunks.length - 1 ? cue.end : start + (duration * text.length) / totalChars;
    result.push({ start, end, text });
    start = end;
  });
  return result;
}

/** 查询识别任务的轮询间隔（毫秒） */
export const SUBTITLE_POLL_INTERVAL_MS = 2000;
/** 最长轮询时间（毫秒）：超过后仍未出结果的片段按「识别超时」处理（后端另有超时兜底） */
const SUBTITLE_POLL_TIMEOUT_MS = 3 * 60 * 1000;
/** 查询接口连续失败几次后放弃该任务（网络抖动时偶尔失败一两次不算失败） */
const SUBTITLE_POLL_MAX_ERRORS = 3;
/** 超时 / 查询失败时给片段的提示 */
const SUBTITLE_TIMEOUT_MESSAGE = '识别超时，请稍后重试';
const SUBTITLE_QUERY_FAILED_MESSAGE = '查询识别结果失败，请稍后重试';

/** 可被中止的等待：中止时立即结束 */
function waitFor(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(done, ms);
    function done() {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

/** 识别任务来源，传给后端仅用于排查和统计 */
export interface SubtitleRecognizeContext {
  /** 短剧编码：后端按剧的语言确定识别语种 */
  shortPlayCode?: string;
  bizType?: SubtitleRecognizeBizType;
  bizId?: string;
}

/** 切出来的一段（单个片段超过 5 分钟时会切成多段） */
interface RecognizePiece extends SubtitleRecognizeItem {
  /** 所属片段 key */
  targetKey: string;
}

/** 把片段切成不超过单次总时长上限的若干段 */
function splitIntoPieces(targets: SubtitleRecognizeTarget[]): RecognizePiece[] {
  const pieces: RecognizePiece[] = [];
  for (const target of targets) {
    const duration = target.endMs - target.startMs;
    const count = Math.max(1, Math.ceil(duration / SUBTITLE_RECOGNIZE_MAX_TOTAL_MS));
    for (let i = 0; i < count; i += 1) {
      const startMs = target.startMs + i * SUBTITLE_RECOGNIZE_MAX_TOTAL_MS;
      pieces.push({
        key: count === 1 ? target.key : `${target.key}~${i}`,
        targetKey: target.key,
        videoUrl: target.videoUrl,
        startMs,
        endMs: Math.min(target.endMs, startMs + SUBTITLE_RECOGNIZE_MAX_TOTAL_MS)
      });
    }
  }
  return pieces;
}

/** 按「最多 20 个、总时长不超过 5 分钟」装批 */
function packBatches(pieces: RecognizePiece[]): RecognizePiece[][] {
  const batches: RecognizePiece[][] = [];
  let current: RecognizePiece[] = [];
  let currentMs = 0;
  for (const piece of pieces) {
    const ms = piece.endMs - piece.startMs;
    if (current.length >= SUBTITLE_RECOGNIZE_MAX_ITEMS || currentMs + ms > SUBTITLE_RECOGNIZE_MAX_TOTAL_MS) {
      if (current.length) batches.push(current);
      current = [];
      currentMs = 0;
    }
    current.push(piece);
    currentMs += ms;
  }
  if (current.length) batches.push(current);
  return batches;
}

/**
 * 把各段结果拼回片段：任一段失败 → 片段失败（保留原字幕）；全部没有台词 → empty；
 * 否则 success，句子时间换算回相对片段起点。
 */
function mergePieceResults(
  target: SubtitleRecognizeTarget,
  pieces: RecognizePiece[],
  pieceResults: Map<string, SubtitleRecognizeResultItem>
): SegmentSubtitleResult {
  const sentences: SubtitleRecognizeSentence[] = [];
  let hasSentence = false;
  for (const piece of pieces) {
    const result = pieceResults.get(piece.key);
    if (!result || result.status === 'failed') {
      return { status: 'failed', sentences: [], errorMessage: result?.errorMessage || null };
    }
    const offset = piece.startMs - target.startMs;
    for (const sentence of result.sentences || []) {
      const text = (sentence.text || '').trim();
      if (text && sentence.endMs > sentence.startMs) {
        hasSentence = true;
        sentences.push({ text, startMs: sentence.startMs + offset, endMs: sentence.endMs + offset });
      }
    }
  }
  return { status: hasSentence ? 'success' : 'empty', sentences, errorMessage: null };
}

/**
 * 字幕识别器：一个编辑器实例一个，卸载时 abort() 取消在途请求。
 */
export function createSubtitleRecognizer(api: SubtitleApi) {
  const fetchSubmitSubtitleTask = api.submit;
  const fetchGetSubtitleTask = api.get;
  const controllers = new Set<AbortController>();

  /** 把还没到终态的片段标成失败（超时 / 查询失败 / 后端漏返回） */
  function failPending(
    batch: RecognizePiece[],
    results: Map<string, SubtitleRecognizeResultItem>,
    message: string | null
  ) {
    batch.forEach(piece => {
      if (!results.has(piece.key)) {
        results.set(piece.key, { key: piece.key, status: 'failed', sentences: [], errorMessage: message });
      }
    });
  }

  /** 收下查询结果里已到终态的片段（processing 的下一轮再看） */
  function collectSettled(items: SubtitleRecognizeTaskItem[] | undefined, results: Map<string, SubtitleRecognizeResultItem>) {
    (items || []).forEach(item => {
      if (item && item.status !== 'processing') {
        results.set(item.key, { ...item, status: item.status, sentences: item.sentences || [] });
      }
    });
  }

  /**
   * 一批片段：提交识别任务 → 每 2 秒查询一次，直到任务 done。
   * 返回该批各段结果；提交失败（参数不合法、服务不可用，原因已由全局拦截器提示）返回 null。
   * 最长轮询 3 分钟，超时或查询连续失败时，未出结果的片段按失败返回，保留原字幕。
   */
  async function runBatchTask(batch: RecognizePiece[], context: SubtitleRecognizeContext, signal: AbortSignal) {
    const { data: submitted, error } = await fetchSubmitSubtitleTask(
      {
        shortPlayCode: context.shortPlayCode || undefined,
        bizType: context.bizType,
        bizId: context.bizId || undefined,
        items: batch.map(({ key, videoUrl, startMs, endMs }) => ({ key, videoUrl, startMs, endMs }))
      },
      { signal }
    );
    // 原条件：error || !submitted?.taskNo。提交即返回全部结果时任务号可能用不上，有结果也算提交成功
    const submittedItems = submitted?.items || submitted?.item;
    if (error || !submitted || (!submitted.taskNo && !submittedItems?.length)) return null;

    const results = new Map<string, SubtitleRecognizeResultItem>();
    // 提交接口已返回的片段结果（命中缓存）直接收下，不必等第一次轮询
    collectSettled(submittedItems, results);
    const isBatchSettled = () => batch.every(piece => results.has(piece.key));
    const deadline = Date.now() + SUBTITLE_POLL_TIMEOUT_MS;
    let errorCount = 0;
    // 这一批全部已出结果就不再轮询（原写法：let status = submitted.status，只看任务状态）
    let status: SubtitleRecognizeTaskStatus = isBatchSettled() ? 'done' : submitted.status;
    // 没有任务号无法轮询：没出结果的片段按失败返回
    if (!submitted.taskNo) status = 'done';
    while (status !== 'done' && !signal.aborted) {
      if (Date.now() >= deadline) {
        failPending(batch, results, SUBTITLE_TIMEOUT_MESSAGE);
        return [...results.values()];
      }
      // eslint-disable-next-line no-await-in-loop
      await waitFor(SUBTITLE_POLL_INTERVAL_MS, signal);
      if (signal.aborted) break;
      // eslint-disable-next-line no-await-in-loop
      const { data: task, error: queryError } = await fetchGetSubtitleTask(submitted.taskNo, { signal });
      if (queryError || !task) {
        errorCount += 1;
        if (errorCount >= SUBTITLE_POLL_MAX_ERRORS) {
          failPending(batch, results, SUBTITLE_QUERY_FAILED_MESSAGE);
          return [...results.values()];
        }
      } else {
        errorCount = 0;
        collectSettled(task.items, results);
        status = task.status;
      }
    }
    // done 时还有没返回的片段（后端漏返回）按失败处理，避免一直显示识别中
    if (!signal.aborted) failPending(batch, results, null);
    return [...results.values()];
  }

  /** 识别一组片段 */
  async function recognize(
    targets: SubtitleRecognizeTarget[],
    context: SubtitleRecognizeContext = {}
  ): Promise<SubtitleRecognizeOutcome> {
    const controller = new AbortController();
    controllers.add(controller);
    const pieces = splitIntoPieces(targets);
    const batches = packBatches(pieces);
    const pieceResults = new Map<string, SubtitleRecognizeResultItem>();
    let requestFailed = false;

    // 异步任务提交即返回：各批同时提交、各自轮询
    // 原实现：最多 2 批同时调用同步接口（单次最长约 50 秒）
    const batchResults = await Promise.all(batches.map(batch => runBatchTask(batch, context, controller.signal)));
    batchResults.forEach(items => {
      if (items === null) requestFailed = true;
      else items.forEach(item => pieceResults.set(item.key, item));
    });
    controllers.delete(controller);

    if (controller.signal.aborted) return { aborted: true, results: new Map(), requestFailed: false };

    const results = new Map<string, SegmentSubtitleResult>();
    for (const target of targets) {
      const ownPieces = pieces.filter(piece => piece.targetKey === target.key);
      results.set(target.key, mergePieceResults(target, ownPieces, pieceResults));
    }
    return { aborted: false, results, requestFailed };
  }

  /** 取消全部在途识别 */
  function abort() {
    controllers.forEach(controller => controller.abort());
    controllers.clear();
  }

  return { recognize, abort };
}
