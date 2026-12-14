<script setup>
import { tr } from '../../i18n/index.js'
import { workspaceBinding } from '../../services/storage/workspaceBinding.js'
import { kernelWritingBookTitle } from '../../services/writing/kernelWritingBook.js'

const { directory } = workspaceBinding()
const title = kernelWritingBookTitle()
</script>

<template>
  <div class="local-project" data-test="local-project-path">
    <strong>{{ title }}</strong>
    <span :aria-label="tr('项目文件夹位置')" dir="auto">{{ directory }}</span>
  </div>
</template>

<style scoped>
.local-project { display: grid; gap: 4px; line-height: 1.5; overflow-wrap: anywhere; }
.local-project strong { color: var(--text-primary); font-size: 14px; }
.local-project span { color: var(--text-secondary); font-size: 12px; user-select: text; }
</style>
