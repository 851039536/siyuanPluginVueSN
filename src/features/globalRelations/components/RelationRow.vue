<!-- 单条文档关系行（文档对模型）：A ↔ B / A → B，含双向标记、引用计数与按方向展开的详情 -->
<template>
  <li class="gr-row">
    <div class="gr-row__main">
      <!-- 左端文档：单向时是真实引用方；双向时是规范序文档 A -->
      <div class="gr-row__doc">
        <Button
          class="gr-row__doc-btn"
          variant="ghost"
          text
          dense
          size="xsmall"
          :title="display.source.hPath || display.source.name"
          @click="emit('open', display.source.id)"
        >
          {{ display.source.name || display.source.id }}
        </Button>
        <span
          v-if="display.source.hPath"
          class="gr-row__doc-path"
          :title="display.source.hPath"
        >
          {{ display.source.hPath }}
        </span>
      </div>

      <div class="gr-row__arrow">
        <!-- 双向关系用环形箭头（repeat），单向用右箭头；两枚图标均已注册 -->
        <IconWrapper
          :name="row.bidirectional ? 'repeat' : 'arrowRight'"
          :size="14"
        />
      </div>

      <!-- 右端文档：单向时是真实被引用方；双向时是规范序文档 B -->
      <div class="gr-row__doc">
        <Button
          class="gr-row__doc-btn"
          variant="ghost"
          text
          dense
          size="xsmall"
          :title="display.target.hPath || display.target.name"
          @click="emit('open', display.target.id)"
        >
          {{ display.target.name || display.target.id }}
        </Button>
        <span
          v-if="display.target.hPath"
          class="gr-row__doc-path"
          :title="display.target.hPath"
        >
          {{ display.target.hPath }}
        </span>
      </div>

      <div class="gr-row__meta">
        <!-- 徽标："双向" -->
        <Tag
          v-if="row.bidirectional"
          variant="info"
          size="xsmall"
        >
          {{ i18n.bidirectionalBadge }}
        </Tag>
        <!-- 徽标："引用 N"（文档对两方向之和） -->
        <Tag
          variant="secondary"
          size="xsmall"
        >
          {{ i18n.refCount }} {{ row.refCount }}
        </Tag>
        <!-- 展开/收起详情（键盘可达：原生 button + aria-expanded/aria-controls） -->
        <Button
          variant="ghost"
          dense
          size="xsmall"
          icon="chevronDown"
          :class="row.detailsExpanded ? 'gr-row__chevron gr-row__chevron--open' : 'gr-row__chevron'"
          :title="row.detailsExpanded ? i18n.collapseDetails : i18n.expandDetails"
          :aria-expanded="row.detailsExpanded"
          :aria-controls="detailsId"
          @click="emit('toggle', row)"
        />
      </div>
    </div>

    <!-- 详情（按需展开）：按方向分区展示锚文本与反链/提及 -->
    <div
      v-if="row.detailsExpanded"
      :id="detailsId"
      class="gr-row__details"
    >
      <!-- 详情加载中："加载中..." -->
      <div
        v-if="row.detailsLoading"
        class="gr-row__details-empty"
      >
        {{ i18n.loading }}
      </div>
      <!-- 详情加载失败："详情加载失败或无数据" -->
      <div
        v-else-if="row.detailsFailed"
        class="gr-row__details-empty"
      >
        {{ i18n.loadDetailFailed }}
      </div>
      <template v-else>
        <div
          v-for="direction in row.directions || []"
          :key="`${direction.from.id}-${direction.to.id}`"
          class="gr-row__direction"
        >
          <!-- 方向标题：引用方 → 被引用方 + 该方向引用数 -->
          <div class="gr-row__details-title">
            {{ direction.from.name || direction.from.id }} → {{ direction.to.name || direction.to.id }}
            <span class="gr-row__direction-count">{{ i18n.refCount }} {{ direction.refCount }}</span>
          </div>

          <!-- 标题："引用锚文本" -->
          <div class="gr-row__details-title">
            {{ i18n.anchorText }}
          </div>
          <!-- 空锚文本："无锚文本" -->
          <div
            v-if="direction.anchorTexts.length === 0"
            class="gr-row__details-empty"
          >
            {{ i18n.noAnchorText }}
          </div>
          <template v-else>
            <ul class="gr-row__contents">
              <li
                v-for="(content, index) in direction.anchorTexts"
                :key="index"
                class="gr-row__content-item"
              >
                {{ content }}
              </li>
            </ul>
            <!-- 锚文本截断提示："仅显示前 {max} 条锚文本" -->
            <div
              v-if="direction.anchorTruncated"
              class="gr-row__details-empty"
            >
              {{ i18n.anchorTextTruncated.replace("{max}", String(ANCHOR_LIMIT)) }}
            </div>
          </template>

          <!-- 标题："反链/提及文档" -->
          <div class="gr-row__details-title">
            {{ i18n.backlinkDocs }}
          </div>
          <!-- 空反链："无反链文档" -->
          <div
            v-if="direction.backlinkDocs.length === 0"
            class="gr-row__details-empty"
          >
            {{ i18n.noBacklinkDocs }}
          </div>
          <template v-else>
            <ul class="gr-row__backlinks">
              <li
                v-for="doc in direction.backlinkDocs"
                :key="doc.id"
                class="gr-row__backlink-item"
              >
                <Button
                  class="gr-row__backlink-name"
                  variant="ghost"
                  text
                  dense
                  block
                  size="xsmall"
                  :title="doc.hPath || doc.name || doc.id"
                  @click="emit('open', doc.id)"
                >
                  {{ doc.name || doc.id }}
                </Button>
                <span
                  v-if="doc.hPath"
                  class="gr-row__backlink-path"
                >{{ doc.hPath }}</span>
              </li>
            </ul>
            <!-- 反链截断提示："仅显示前 {max} 个反链/提及文档" -->
            <div
              v-if="direction.backlinkTruncated"
              class="gr-row__details-empty"
            >
              {{ i18n.backlinkTruncated.replace("{max}", String(BACKLINK_LIMIT)) }}
            </div>
          </template>
        </div>
      </template>
    </div>
  </li>
</template>

<script setup lang="ts">
import type {
  GlobalRelationRow,
  GlobalRelationsI18n,
} from "../types"
import { computed } from "vue"
import Button from "@/components/Button.vue"
import IconWrapper from "@/components/IconWrapper.vue"
import Tag from "@/components/Tag.vue"
import {
  DETAIL_ANCHOR_LIMIT,
  DETAIL_BACKLINK_LIMIT,
  resolveRelationDisplay,
} from "../utils"

interface Props {
  row: GlobalRelationRow
  i18n: GlobalRelationsI18n
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: "toggle", row: GlobalRelationRow): void
  (e: "open", docId: string): void
}>()

/** 详情容器 id（供展开按钮的 aria-controls 指向） */
const detailsId = computed(() => `gr-details-${props.row.pairKey}`)

/** 左右展示顺序：单向按真实方向，双向按规范序 */
const display = computed(() => resolveRelationDisplay(props.row))

/** 截断提示中的上限（与数据层常量同源，避免文案与实现脱节） */
const ANCHOR_LIMIT = DETAIL_ANCHOR_LIMIT
const BACKLINK_LIMIT = DETAIL_BACKLINK_LIMIT
</script>

<style scoped lang="scss">
@use "../styles/RelationRow.scss";
</style>
