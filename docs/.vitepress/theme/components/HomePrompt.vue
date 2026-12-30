<script setup lang="ts">
import { ref } from 'vue'
import { useData } from 'vitepress'

const { frontmatter } = useData()
const copied = ref(false)

const prompt = `请帮我安装并使用 Kite。没有 kite 时，先全局安装 @kitecd/cli，再确认 kite --version。然后运行 kite prompt，并按它打印的说明继续。缺少服务地址、Token 或项目信息时再问我。做完后告诉我结果。`

async function copyPrompt() {
  await navigator.clipboard.writeText(prompt)
  copied.value = true
  window.setTimeout(() => {
    copied.value = false
  }, 1600)
}
</script>

<template>
  <section v-if="frontmatter.layout === 'home'" class="home-prompt">
    <pre class="home-prompt-text">{{ prompt }}</pre>
    <button class="home-prompt-copy" type="button" @click="copyPrompt">
      {{ copied ? '已复制' : '复制' }}
    </button>
  </section>
</template>

<style scoped>
.home-prompt {
  max-width: 1152px;
  margin: 0 auto;
  padding: 0 24px 8px;
}
.home-prompt-text {
  margin: 0;
  padding: 16px 18px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
}
.home-prompt-copy {
  margin-top: 12px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--vp-c-brand-1);
  border-radius: 8px;
  background: var(--vp-c-brand-1);
  color: var(--vp-c-white);
  font-size: 14px;
  cursor: pointer;
}
.home-prompt-copy:hover {
  background: var(--vp-c-brand-2);
  border-color: var(--vp-c-brand-2);
}
</style>
