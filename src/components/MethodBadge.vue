<template>
  <span :class="['inline-block rounded-lg font-bold uppercase tracking-tight px-1.5 py-0.5 text-[10px]', config.colorClass]">
    {{ config.shortLabel }}
  </span>
</template>

<script setup>
import { computed } from 'vue';
import { getMethod } from '../methodConfig.js';

const props = defineProps({
  method: {
    type: String,
    required: true
  }
});

const config = computed(() => getMethod(props.method));
</script>
