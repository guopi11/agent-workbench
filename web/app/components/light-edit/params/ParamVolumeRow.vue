<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { NInput, NSlider } from 'naive-ui';
import {
  VOLUME_DB_MAX,
  VOLUME_DB_MIN,
  VOLUME_DB_STEP,
  clampDb,
  dbFromSlider,
  formatDb,
  parseDbInput,
  sliderFromDb
} from '~/utils/light-edit/volume-db';

defineOptions({ name: 'ParamVolumeRow' });

interface Props {
  /** 参数名称，同时作为滑杆和输入框的可读名称 */
  label?: string;
  /** 当前音量（dB，静音为 -Infinity）；多选且不一致时是滑杆的参考位置 */
  value: number;
  /** 多选且各段音量不同：输入框显示「多个值」，滑杆与箭头按各段原音量相对增减 */
  mixed?: boolean;
  disabled?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  label: '音量',
  mixed: false,
  disabled: false
});

const emit = defineEmits<{
  /** 绝对值：所有目标片段都改成这个 dB */
  set: [db: number];
  /** 相对增量（dB）：相对本次调整开始时各段的原音量 */
  adjust: [delta: number];
  /** 本次相对调整结束（松开滑杆 / 点完一次箭头），父组件据此丢弃原音量快照 */
  adjustEnd: [];
}>();

const sliderValue = computed(() => sliderFromDb(props.value));

/** 相对调整开始时滑杆所在位置；null = 不在调整中 */
let sessionStart: number | null = null;

function endSession() {
  if (sessionStart === null) return;
  sessionStart = null;
  window.removeEventListener('pointerup', endSession);
  emit('adjustEnd');
}

/** 开始一次相对调整；松手（全局 pointerup）即结束，点击滑轨不触发 dragstart 时也能收尾 */
function startSession() {
  if (sessionStart !== null) return;
  sessionStart = sliderValue.value;
  window.addEventListener('pointerup', endSession);
}

onBeforeUnmount(endSession);

function handleSliderUpdate(next: number) {
  const db = dbFromSlider(next);
  if (!props.mixed) {
    emit('set', db);
    return;
  }
  startSession();
  emit('adjust', sliderFromDb(db) - (sessionStart ?? sliderValue.value));
}

/** 上下箭头：单段 / 一致时直接给新值；多段不一致时按步长相对增减一次 */
function handleStep(direction: 1 | -1) {
  if (props.mixed) {
    emit('adjust', direction * VOLUME_DB_STEP);
    emit('adjustEnd');
  } else {
    const base = Number.isFinite(props.value) ? props.value : VOLUME_DB_MIN;
    emit('set', clampDb(base + direction * VOLUME_DB_STEP));
  }
  syncEditingText();
}

const canStepUp = computed(() => !props.disabled && props.value < VOLUME_DB_MAX);
const canStepDown = computed(() => !props.disabled && Number.isFinite(props.value));

/** 输入框：编辑中显示用户输入，按回车或失焦才生效；无效内容不生效并恢复原值 */
const editingText = ref<string | null>(null);
const displayText = computed(() => {
  if (editingText.value !== null) return editingText.value;
  return props.mixed ? '' : formatDb(props.value);
});

function handleInputFocus() {
  editingText.value = props.mixed ? '' : formatDb(props.value);
}

function handleInputUpdate(text: string) {
  editingText.value = text;
}

function commitInput() {
  const text = editingText.value;
  editingText.value = null;
  if (text === null) return;
  const db = parseDbInput(text);
  if (db === null) return;
  emit('set', db);
}

/**
 * 验收：点上下箭头后视频轴的音量变了，输入框还停在旧值。
 * 箭头在 NInput 里，点击会让输入框获得焦点进入编辑态（editingText 记下点击前的值），编辑态只显示 editingText。
 * 等父组件把新音量传下来后，把编辑中的文字换成新值。
 */
function syncEditingText() {
  nextTick(() => {
    if (editingText.value !== null) editingText.value = props.mixed ? '' : formatDb(props.value);
  });
}

/** 输入框里按键盘上下键：与点上下箭头一致（原来键盘上下键不起作用） */
function handleInputArrowKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  if (event.key === 'ArrowUp' && canStepUp.value) handleStep(1);
  else if (event.key === 'ArrowDown' && canStepDown.value) handleStep(-1);
}
</script>

<template>
  <div class="param-volume-row">
    <span class="param-volume-label">{{ label }}</span>
    <NSlider
      style="flex: 1; min-width: 0"
      :value="sliderValue"
      :min="VOLUME_DB_MIN"
      :max="VOLUME_DB_MAX"
      :step="VOLUME_DB_STEP"
      :disabled="disabled"
      :tooltip="false"
      :keyboard="false"
      :aria-label="label"
      @dragstart="startSession"
      @update:value="handleSliderUpdate"
    />
    <NInput
      class="param-volume-input"
      size="small"
      :value="displayText"
      :placeholder="mixed ? '多个值' : ''"
      :disabled="disabled"
      :input-props="{ 'aria-label': label }"
      @focus="handleInputFocus"
      @update:value="handleInputUpdate"
      @blur="commitInput"
      @keydown.enter.prevent="commitInput"
      @keydown="handleInputArrowKey"
    >
      <template #suffix>
        <span class="param-volume-steps">
          <button
            type="button"
            class="param-volume-step"
            :disabled="!canStepUp"
            :aria-label="`${label}增加 ${VOLUME_DB_STEP}dB`"
            @mousedown.prevent
            @click="handleStep(1)"
          >
            <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
              <path d="M0 5 4 0l4 5z" fill="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            class="param-volume-step"
            :disabled="!canStepDown"
            :aria-label="`${label}减少 ${VOLUME_DB_STEP}dB`"
            @mousedown.prevent
            @click="handleStep(-1)"
          >
            <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
              <path d="M0 0h8L4 5z" fill="currentColor" />
            </svg>
          </button>
        </span>
      </template>
    </NInput>
  </div>
</template>

<style scoped>
/* 与 ParamNumberRow 同尺寸，参数模块里整列对齐 */
.param-volume-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
}

.param-volume-label {
  flex: none;
  width: 64px;
  color: #374151;
  font-size: 13px;
}

.param-volume-input {
  flex: none;
  width: 96px;
}

/* 数字居中 */
.param-volume-input :deep(input) {
  text-align: center;
}

.param-volume-steps {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.param-volume-step {
  display: flex;
  width: 14px;
  height: 10px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: #6b7280;
  cursor: pointer;
}

.param-volume-step:hover:not(:disabled) {
  color: var(--primary-color, #2563eb);
}

/* 到达上下限时箭头变灰 */
.param-volume-step:disabled {
  color: #d1d5db;
  cursor: not-allowed;
}

.param-volume-step:focus-visible {
  outline: 2px solid var(--primary-color, #2563eb);
  outline-offset: 1px;
}
</style>
