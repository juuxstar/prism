<template>
	<router-view />
</template>

<script lang="ts">
import { Component, Vue } from 'vue-facing-decorator';

/** Root shell that renders the active route via vue-router. */
@Component
class AppShell extends Vue {}

export default AppShell;
</script>
