<script setup lang="ts">
import { ref } from 'vue'
import { useData } from 'vitepress'

const { frontmatter } = useData()
const copied = ref(false)
let copyTimer: number | undefined

const prompt = '帮我把 Kite 用起来吧：如果本机还没装 kite，先全局装一下 @kitecd/cli，然后运行 kite prompt 按里面的指引帮我搞定。缺地址或 Token 再问我就行。'

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(prompt)
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = prompt
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    document.body.removeChild(textarea)
  }
  copied.value = true
  if (copyTimer) window.clearTimeout(copyTimer)
  copyTimer = window.setTimeout(() => {
    copied.value = false
  }, 1800)
}
</script>

<template>
  <section v-if="frontmatter.layout === 'home'" class="home-prompt" aria-label="Agent Prompt">
    <div class="home-prompt-card" :class="{ 'is-copied': copied }">
      <p class="home-prompt-text">{{ prompt }}</p>
      <button
        class="home-prompt-copy"
        :class="{ 'is-copied': copied }"
        type="button"
        @click="copyPrompt"
      >
        <svg v-if="!copied" class="home-prompt-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        <svg v-else class="home-prompt-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="20 6 9 17 4 12" />
        </svg>
        <span>{{ copied ? '已复制' : '复制发给 Agent' }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.home-prompt {
  max-width: 1152px;
  margin: 0 auto 24px;
  padding: 0 24px;
}

.home-prompt-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 18px 20px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  background: var(--vp-c-bg-soft);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.04);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.home-prompt-card:hover {
  border-color: var(--vp-c-brand-1);
}

.home-prompt-card.is-copied {
  border-color: #10b981;
}

.home-prompt-text {
  margin: 0;
  color: var(--vp-c-text-1);
  font-size: 15px;
  line-height: 1.7;
  flex: 1;
  min-width: 0;
  user-select: all;
}

.home-prompt-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-shrink: 0;
  height: 40px;
  padding: 0 18px;
  border: 1px solid var(--vp-c-brand-1);
  border-radius: 10px;
  background: var(--vp-c-brand-1);
  color: var(--vp-c-white);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease, transform 0.12s ease;
}

.home-prompt-copy:hover {
  background: var(--vp-c-brand-2);
  border-color: var(--vp-c-brand-2);
}

.home-prompt-copy:active {
  transform: scale(0.98);
}

.home-prompt-copy.is-copied {
  background: #10b981;
  border-color: #10b981;
}

.home-prompt-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

@media (max-width: 640px) {
  .home-prompt {
    padding: 0 16px;
    margin-bottom: 16px;
  }

  .home-prompt-card {
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
    padding: 16px;
  }

  .home-prompt-text {
    font-size: 14px;
  }

  .home-prompt-copy {
    width: 100%;
  }
}
</style>
