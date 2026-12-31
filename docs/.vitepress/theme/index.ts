import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import { h } from 'vue'
import HomePrompt from './components/HomePrompt.vue'
import HomeStats from './components/HomeStats.vue'
import StatsPanel from './components/StatsPanel.vue'

export default {
  extends: DefaultTheme,
  Layout() {
    return h(DefaultTheme.Layout, null, {
      'home-hero-after': () => h(HomePrompt)
    })
  },
  enhanceApp({ app }) {
    app.component('HomeStats', HomeStats)
    app.component('StatsPanel', StatsPanel)
  }
} satisfies Theme
