<script setup lang="ts">
import { computed } from 'vue';
import { NInputNumber, NSlider } from 'naive-ui';

defineOptions({ name: 'ParamNumberRow' });

interface Props {
  /** 参数名称，同时作为滑杆和数值框的可读名称 */
  label: string;
  min: number;
  max: number;
  step?: number;
  /** 跟在数字后面的单位，如 s、%、°；像素类数值不传 */
  unit?: string;
  disabled?: boolean;
  /** 子参数（描边/阴影/背景下的参数）字号小一级 */
  sub?: boolean;
  /**
   * 数值框右侧用上下箭头（与音量行一致）代替 NInputNumber 自带的 -/+ 按钮。
   * 验收：淡入淡出 10.0s 时 -/+ 按钮挤占宽度、数字显示不全，改成和音量一样的上下箭头。
   */
  stepArrows?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  step: 1,
  unit: '',
  disabled: false,
  sub: false,
  stepArrows: false
});

const value = defineModel<number>('value', { required: true });

/** 小数位数跟随步长，避免 0.1 步长时出现 0.30000000000000004 */
const precision = computed(() => {
  const [, decimals = ''] = String(props.step).split('.');
  return decimals.length;
});

/**
 * 数值框解析（需求 1.9）：带不带单位都可以，如「80」「80%」「0.5s」「90°」。
 * 空串返回 null、无效内容返回 NaN：两者都不生效，失焦后 NInputNumber 按当前值恢复显示。
 * 不传 parse 时 naive-ui 用 Number(text)，带单位的输入会被当成无效内容。
 */
function parseInput(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const withoutUnit = props.unit && trimmed.endsWith(props.unit) ? trimmed.slice(0, -props.unit.length) : trimmed;
  const normalized = withoutUnit.trim();
  return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(normalized) ? Number(normalized) : Number.NaN;
}

/** 与 parse 配套的显示格式：按步长的小数位数显示，单位由 suffix 展示 */
function formatValue(next: number | null): string {
  return next === null ? '' : next.toFixed(precision.value);
}

/** 滑杆和数值框共用：超出范围夹到最近的上下限，无效输入（清空）不生效 */
function handleUpdate(next: number | null) {
  if (next === null || !Number.isFinite(next)) return;
  value.value = Math.min(props.max, Math.max(props.min, next));
}

const canStepUp = computed(() => !props.disabled && value.value < props.max);
const canStepDown = computed(() => !props.disabled && value.value > props.min);

/** 上下箭头：按步长增减一次，结果按步长精度取整，避免浮点误差累积 */
function handleStep(direction: 1 | -1) {
  const factor = 10 ** precision.value;
  handleUpdate(Math.round((value.value + direction * props.step) * factor) / factor);
}
</script>

<template>
  <div class="param-number-row" :class="{ 'is-sub': sub }">
    <span class="param-number-label">{{ label }}</span>
    <NSlider
      style="flex: 1; min-width: 0"
      :value="value"
      :min="min"
      :max="max"
      :step="step"
      :disabled="disabled"
      :tooltip="false"
      :aria-label="label"
      @update:value="handleUpdate"
    />
    <NInputNumber
      class="param-number-input"
      size="small"
      :value="value"
      :min="min"
      :max="max"
      :step="step"
      :precision="precision"
      :parse="parseInput"
      :format="formatValue"
      :disabled="disabled"
      :show-button="!stepArrows"
      :input-props="{ 'aria-label': label }"
      @update:value="handleUpdate"
    >
      <template v-if="unit || stepArrows" #suffix>
        <span v-if="unit">{{ unit }}</span>
        <!-- 与 ParamVolumeRow 的上下箭头同样式 -->
        <span v-if="stepArrows" class="param-number-steps">
          <button
            type="button"
            class="param-number-step"
            :disabled="!canStepUp"
            :aria-label="`${label}增加 ${step}${unit}`"
            @mousedown.prevent
            @click="handleStep(1)"
          >
            <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
              <path d="M0 5 4 0l4 5z" fill="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            class="param-number-step"
            :disabled="!canStepDown"
            :aria-label="`${label}减少 ${step}${unit}`"
            @mousedown.prevent
            @click="handleStep(-1)"
          >
            <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
              <path d="M0 0h8L4 5z" fill="currentColor" />
            </svg>
          </button>
        </span>
      </template>
    </NInputNumber>
  </div>
</template>

<style scoped>
.param-number-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
}

.param-number-label {
  flex: none;
  width: 64px;
  color: #374151;
  font-size: 13px;
}

.param-number-row.is-sub .param-number-label {
  color: #6b7280;
  font-size: 12px;
}

/* 数值框较窄、数字居中 */
.param-number-input {
  flex: none;
  width: 96px;
}

.param-number-input :deep(input) {
  text-align: center;
}

.param-number-steps {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-left: 4px;
}

.param-number-step {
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

.param-number-step:hover:not(:disabled) {
  color: var(--primary-color, #2563eb);
}

/* 到达上下限时箭头变灰 */
.param-number-step:disabled {
  color: #d1d5db;
  cursor: not-allowed;
}

.param-number-step:focus-visible {
  outline: 2px solid var(--primary-color, #2563eb);
  outline-offset: 1px;
}
</style>
