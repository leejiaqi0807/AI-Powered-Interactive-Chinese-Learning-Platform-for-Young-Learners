<template>
  <div class="page-stack public-doc">
    <PageHeaderBlock :title="t('common.exploreClasses')" />

    <ClassCatalogueList audience="public">
      <template #card="{ card, query }">
        <ClassCatalogueCard :card="card" :to="{ name: 'class-detail', params: { classId: card.id }, query }" />
      </template>
    </ClassCatalogueList>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import ClassCatalogueCard from '@/components/classes/ClassCatalogueCard.vue'
import ClassCatalogueList from '@/components/classes/ClassCatalogueList.vue'
import PageHeaderBlock from '@/components/layout/PageHeaderBlock.vue'

const { t } = useI18n()
</script>
