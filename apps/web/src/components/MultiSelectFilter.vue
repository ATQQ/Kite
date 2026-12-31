<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'

export type MultiSelectOption = {
  value: string
  label: string
  count?: number
  mono?: boolean
}

const props = withDefaults(defineProps<{
  modelValue: string[]
  options: MultiSelectOption[]
  label: string
  emptyLabel?: string
  clearLabel?: string
  ariaLabel?: string
}>(), {
  emptyLabel: '',
  clearLabel: '',
})

const emit = defineEmits<{
  'update:modelValue': [string[]]
}>()

const open = ref(false)
const rootEl = ref<HTMLElement | null>(null)

const selectedSet = computed(() => new Set(props.modelValue))

const triggerText = computed(() => {
  if (props.modelValue.length === 0) return props.emptyLabel || props.label
  if (props.modelValue.length === 1) {
    const opt = props.options.find((item) => item.value === props.modelValue[0])
    const selected = opt?.label || props.modelValue[0]
    return props.label ? `${props.label} · ${selected}` : selected
  }
  return props.label
})

function toggleOpen() {
  open.value = !open.value
}

function toggleValue(value: string) {
  const next = selectedSet.value.has(value)
    ? props.modelValue.filter((item) => item !== value)
    : [...props.modelValue, value]
  emit('update:modelValue', next)
}

function clear() {
  emit('update:modelValue', [])
}

function onDocumentPointerDown(e: MouseEvent) {
  if (!open.value) return
  const target = e.target
  if (rootEl.value && target instanceof Node && rootEl.value.contains(target)) return
  open.value = false
}

function onDocumentKeydown(e: KeyboardEvent) {
  if (open.value && e.key === 'Escape') {
    open.value = false
  }
}

onMounted(() => {
  window.addEventListener('mousedown', onDocumentPointerDown)
  window.addEventListener('keydown', onDocumentKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('mousedown', onDocumentPointerDown)
  window.removeEventListener('keydown', onDocumentKeydown)
})
</script>

<template>
  <div ref="rootEl" class="relative shrink-0">
    <button
      type="button"
      class="inline-flex items-center gap-1.5 max-w-[14rem] px-2.5 py-2 text-sm rounded-md border transition-colors whitespace-nowrap"
      :class="modelValue.length > 0 || open
        ? 'border-primary/50 text-primary bg-primary/10'
        : 'border-border text-textMuted hover:text-textMain bg-panel'"
      :aria-expanded="open"
      :aria-label="ariaLabel || label"
      @click="toggleOpen"
    >
      <span class="truncate">{{ triggerText }}</span>
      <span
        v-if="modelValue.length > 1"
        class="inline-flex items-center justify-center min-w-[1.125rem] h-4 px-1 rounded-full bg-primary text-white text-[10px] font-medium tabular-nums"
      >{{ modelValue.length }}</span>
      <ChevronDown class="w-3.5 h-3.5 shrink-0 opacity-70 transition-transform" :class="open ? 'rotate-180' : ''" />
    </button>
    <div
      v-if="open"
      class="absolute left-0 top-full mt-1 z-50 w-56 max-w-[calc(100vw-2rem)] max-h-64 overflow-auto bg-panel border border-border rounded-lg shadow-2xl py-1"
      role="listbox"
      :aria-label="ariaLabel || label"
      @click.stop
    >
      <div class="flex items-center justify-between px-3 py-1.5 border-b border-border">
        <span class="text-xs font-medium text-textMuted">{{ label }}</span>
        <button
          v-if="modelValue.length > 0 && clearLabel"
          type="button"
          class="text-[11px] text-primary hover:underline"
          @click="clear"
        >{{ clearLabel }}</button>
      </div>
      <button
        v-for="opt in options"
        :key="opt.value"
        type="button"
        role="option"
        class="flex items-center w-full px-3 py-1.5 text-sm text-left dark:hover:bg-white/5 hover:bg-black/5 transition-colors"
        :aria-selected="selectedSet.has(opt.value)"
        @click="toggleValue(opt.value)"
      >
        <span
          class="mr-2 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border"
          :class="selectedSet.has(opt.value) ? 'border-primary bg-primary text-white' : 'border-border'"
        >
          <span v-if="selectedSet.has(opt.value)" class="text-[9px] leading-none">✓</span>
        </span>
        <span class="flex-1 truncate" :class="opt.mono ? 'font-mono text-xs' : ''">{{ opt.label }}</span>
        <span v-if="opt.count != null" class="ml-2 text-[10px] text-textMuted tabular-nums">{{ opt.count }}</span>
      </button>
      <div v-if="options.length === 0" class="px-3 py-3 text-xs text-textMuted">—</div>
    </div>
  </div>
</template>
