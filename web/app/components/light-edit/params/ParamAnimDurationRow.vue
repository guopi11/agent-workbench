<script setup lang="ts">
import { computed, ref } from 'vue';
import { NInputNumber } from 'naive-ui';
import { TEXT_ANIM_STEP_SEC, getTextAnimRange } from '~/utils/light-edit/text-animation';

defineOptions({ name: 'ParamAnimDurationRow' });

/**
 * 文字动画时长条（animation.doc 10.2）：入场、出场共用一条，条长 = 文字片段时长。
 * 左侧滑块 / 数值控制入场时长（从左端算），右侧滑块 / 数值控制出场时长（从右端算）；
 * 两个滑块上下错开，不能交叉，入场 + 出场不超过片段时长。只设置一种动画时只显示对应一侧。
 * 组件只负责交互和范围限制，写回片段、撤销记录由父组件处理。
 */
interface Props {
  /** 文字片段时长（秒） */
  clipDuration: number;
  /** 是否设置了入场动画 */
  showIn: boolean;
  /** 是否设置了出场动画 */
  showOut: boolean;
  disabled?: boolean;
}

const props = withDefaults(defineProps<Props>(), { disabled: false });

const inDuration = defineModel<number>('inDuration', { required: true });
const outDuration = defineModel<number>('outDuration', { required: true });

type Kind = 'in' | 'out';

const trackRef = ref<HTMLElement | null>(null);

/** 各侧可设置范围：上限 = 片段时长 - 另一侧时长，下限通常 0.1s，剩余不足时按剩余时长 */
function getRange(kind: Kind) {
  return getTextAnimRange(
    {
      in: props.showIn ? 'on' : 'none',
      inDuration: inDuration.value,
      out: props.showOut ? 'on' : 'none',
      outDuration: outDuration.value
    },
    kind,
    props.clipDuration
  );
}

const inRange = computed(() => getRange('in'));
const outRange = computed(() => getRange('out'));

/** 秒 → 时长条上的百分比位置 */
function toPercent(sec: number) {
  if (props.clipDuration <= 0) return '0%';
  return `${Math.min(100, Math.max(0, (sec / props.clipDuration) * 100))}%`;
}

function formatSec(sec: number) {
  return `${(Math.round(sec * 10) / 10).toFixed(1)} 秒`;
}

/** 按 0.1s 取整并夹到可设置范围，值没变就不触发更新（拖动时避免重复写回、重复记撤销） */
function commit(kind: Kind, sec: number) {
  if (props.disabled || !Number.isFinite(sec)) return;
  const { min, max } = kind === 'in' ? inRange.value : outRange.value;
  const next = Math.min(max, Math.max(min, Math.round(sec * 10) / 10));
  const model = kind === 'in' ? inDuration : outDuration;
  if (Math.abs(next - model.value) < 1e-6) return;
  model.value = next;
}

/** 指针横坐标 → 时长：入场从左端算，出场从右端算 */
function commitFromClientX(kind: Kind, clientX: number) {
  const rect = trackRef.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0) return;
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const sec = ratio * props.clipDuration;
  commit(kind, kind === 'in' ? sec : props.clipDuration - sec);
}

function handlePointerDown(kind: Kind, event: PointerEvent) {
  if (props.disabled) return;
  event.preventDefault();
  const handle = event.currentTarget as HTMLElement;
  handle.focus();
  // 指针捕获后移动、松开事件都派发到滑块本身，拖出时长条也能继续拖
  handle.setPointerCapture?.(event.pointerId);
  const onMove = (e: PointerEvent) => commitFromClientX(kind, e.clientX);
  const onEnd = () => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onEnd);
    handle.removeEventListener('pointercancel', onEnd);
  };
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onEnd);
  handle.addEventListener('pointercancel', onEnd);
}

/**
 * 键盘调节：入场滑块向右 / 向上加长；出场滑块从右端算，向左 / 向上加长。Home / End 到上下限。
 */
function handleKeydown(kind: Kind, event: KeyboardEvent) {
  const current = kind === 'in' ? inDuration.value : outDuration.value;
  const { min, max } = kind === 'in' ? inRange.value : outRange.value;
  const growKey = kind === 'in' ? 'ArrowRight' : 'ArrowLeft';
  const shrinkKey = kind === 'in' ? 'ArrowLeft' : 'ArrowRight';
  let next: number | null = null;
  if (event.key === growKey || event.key === 'ArrowUp') next = current + TEXT_ANIM_STEP_SEC;
  else if (event.key === shrinkKey || event.key === 'ArrowDown') next = current - TEXT_ANIM_STEP_SEC;
  else if (event.key === 'Home') next = min;
  else if (event.key === 'End') next = max;
  if (next === null) return;
  event.preventDefault();
  commit(kind, next);
}

function handleInputUpdate(kind: Kind, value: number | null) {
  if (value === null) return;
  commit(kind, value);
}
</script>

<template>
  <div class="anim-duration" :class="{ 'is-disabled': disabled }">
    <div class="anim-duration-head">
      <span class="anim-duration-title">动画时长</span>
      <span class="anim-duration-total">片段 {{ formatSec(clipDuration) }}</span>
    </div>

    <div ref="trackRef" class="anim-duration-track">
      <div class="anim-duration-rail" />
      <div v-if="showIn" class="anim-duration-fill is-in" :style="{ width: toPercent(inDuration) }" />
      <div v-if="showOut" class="anim-duration-fill is-out" :style="{ width: toPercent(outDuration) }" />
      <!-- 入场滑块在时长条上方、出场滑块在下方，上下错开，靠得很近时也能分别拖动 -->
      <div
        v-if="showIn"
        class="is-in anim-duration-handle"
        role="slider"
        :tabindex="disabled ? -1 : 0"
        aria-label="入场动画时长"
        aria-orientation="horizontal"
        :aria-valuemin="inRange.min"
        :aria-valuemax="inRange.max"
        :aria-valuenow="inDuration"
        :aria-valuetext="formatSec(inDuration)"
        :aria-disabled="disabled"
        :style="{ left: toPercent(inDuration) }"
        @pointerdown="handlePointerDown('in', $event)"
        @keydown="handleKeydown('in', $event)"
      />
      <div
        v-if="showOut"
        class="anim-duration-handle is-out"
        role="slider"
        :tabindex="disabled ? -1 : 0"
        aria-label="出场动画时长"
        aria-orientation="horizontal"
        :aria-valuemin="outRange.min"
        :aria-valuemax="outRange.max"
        :aria-valuenow="outDuration"
        :aria-valuetext="formatSec(outDuration)"
        :aria-disabled="disabled"
        :style="{ left: toPercent(clipDuration - outDuration) }"
        @pointerdown="handlePointerDown('out', $event)"
        @keydown="handleKeydown('out', $event)"
      />
    </div>

    <div class="anim-duration-inputs">
      <div v-if="showIn" class="anim-duration-field">
        <span class="anim-duration-label">入场</span>
        <!--
          吸底操作条要紧凑：tiny 尺寸、去掉 -/+ 按钮，数字和单位才能完整显示（键盘上下键、拖滑块仍可调）。
          原写法：size="small"，带 -/+ 按钮，96px 宽时只剩约 40px 显示数字，秒数被截断
        -->
        <NInputNumber
          class="anim-duration-input"
          size="tiny"
          :show-button="false"
          :value="inDuration"
          :min="inRange.min"
          :max="inRange.max"
          :step="TEXT_ANIM_STEP_SEC"
          :precision="1"
          :disabled="disabled"
          :input-props="{ 'aria-label': '入场动画时长' }"
          @update:value="handleInputUpdate('in', $event)"
        >
          <template #suffix>s</template>
        </NInputNumber>
      </div>
      <div v-if="showOut" class="anim-duration-field is-out">
        <span class="anim-duration-label">出场</span>
        <!-- 同入场：tiny、无 -/+ 按钮。原写法 size="small" -->
        <NInputNumber
          class="anim-duration-input"
          size="tiny"
          :show-button="false"
          :value="outDuration"
          :min="outRange.min"
          :max="outRange.max"
          :step="TEXT_ANIM_STEP_SEC"
          :precision="1"
          :disabled="disabled"
          :input-props="{ 'aria-label': '出场动画时长' }"
          @update:value="handleInputUpdate('out', $event)"
        >
          <template #suffix>s</template>
        </NInputNumber>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * 吸底操作条整体缩小（字号 13/12 → 12/11，时长条 44 → 36px，滑块 14 → 12px，数值框 tiny），
 * 少占参数区高度，秒数完整显示。原值见各条规则里的「原」注释
 */
.anim-duration {
  display: flex;
  flex-direction: column;
  /* 原：gap: 6px; */
  gap: 4px;
}

.anim-duration.is-disabled {
  opacity: 0.5;
}

.anim-duration-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 原：font-size: 13px; */
  font-size: 12px;
}

.anim-duration-title {
  color: #374151;
  font-weight: 600;
}

.anim-duration-total {
  color: #9ca3af;
  /* 原：font-size: 12px; */
  font-size: 11px;
}

/*
 * 高 36px：上 12px 放入场滑块，中间是时长条，下 12px 放出场滑块；左右留出滑块半宽，端点滑块不被裁掉。
 * 原：height: 44px; margin: 0 7px;（滑块 14px）
 */
.anim-duration-track {
  position: relative;
  height: 36px;
  margin: 0 6px;
}

/* 原：top: 19px; height: 6px; border-radius: 3px; */
.anim-duration-rail,
.anim-duration-fill {
  position: absolute;
  top: 15px;
  height: 5px;
  border-radius: 3px;
}

.anim-duration-rail {
  right: 0;
  left: 0;
  background: #e5e7eb;
}

.anim-duration-fill.is-in {
  left: 0;
  background: rgba(37, 99, 235, 0.35);
}

.anim-duration-fill.is-out {
  right: 0;
  background: rgba(245, 158, 11, 0.4);
}

/* 原：width / height: 14px */
.anim-duration-handle {
  position: absolute;
  width: 12px;
  height: 12px;
  border: 2px solid #fff;
  border-radius: 4px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  cursor: ew-resize;
  transform: translateX(-50%);
  touch-action: none;
}

/* 竖线把滑块连到时长条上，指出时长的分界位置 */
.anim-duration-handle::after {
  content: '';
  position: absolute;
  left: 50%;
  width: 2px;
  /* 原：height: 8px; */
  height: 7px;
  transform: translateX(-50%);
}

.anim-duration-handle.is-in {
  top: 0;
  background: #2563eb;
}

/* 原：top: 12px; 竖线从滑块下沿接到时长条（15~20px） */
.anim-duration-handle.is-in::after {
  top: 10px;
  background: #2563eb;
}

.anim-duration-handle.is-out {
  bottom: 0;
  background: #f59e0b;
}

/* 原：bottom: 12px; 竖线从滑块上沿接到时长条 */
.anim-duration-handle.is-out::after {
  bottom: 10px;
  background: #f59e0b;
}

.anim-duration-handle:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

.is-disabled .anim-duration-handle {
  cursor: not-allowed;
}

.anim-duration-inputs {
  display: flex;
  align-items: center;
  gap: 8px;
}

.anim-duration-field {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* 出场数值固定靠右，与右侧滑块对应；只设置出场时也不跑到左边 */
.anim-duration-field.is-out {
  margin-left: auto;
}

.anim-duration-label {
  color: #6b7280;
  /* 原：font-size: 12px; */
  font-size: 11px;
}

/* 原：width: 96px;（带 -/+ 按钮）。去掉按钮后 72px 足够显示「10.0 s」 */
.anim-duration-input {
  width: 72px;
}

.anim-duration-input :deep(input) {
  text-align: center;
  font-size: 12px;
}
</style>
