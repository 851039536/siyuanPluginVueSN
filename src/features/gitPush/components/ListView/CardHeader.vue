<!-- gitPush 项目卡片顶栏信息区（星标/名称/路径/md 徽章/分支/备注，操作按钮区委托 CardHeaderActions） -->
<template>
  <div class="gp-card-top">
    <div class="gp-card-info">
      <div class="gp-card-name-row">
        <!-- 收起按钮（仅手风琴模式展开时显示；tooltip："收起详情"） -->
        <Button
          v-if="collapsible"
          class="gp-collapse-btn"
          variant="ghost"
          text
          size="xsmall"
          dense
          icon="chevronUp"
          :title="i18n.cardCollapse"
          aria-expanded="true"
          @click.stop="emit('toggleCollapse')"
        />
        <!-- 收藏星标（悬停提示："取消收藏"/"收藏置顶"；text 外观保留原有的无边框弱化形态） -->
        <Button
          class="gp-star-btn"
          :class="{ 'gp-star-btn--active': project.starred }"
          variant="ghost"
          text
          size="xsmall"
          dense
          :loading="shared.starSaving.has(project.id)"
          :icon="project.starred ? 'star' : 'starOutline'"
          :title="shared.starSaving.has(project.id) ? i18n.starSaving : (project.starred ? i18n.unstar : i18n.starPin)"
          :aria-busy="shared.starSaving.has(project.id)"
          @click.stop="ops.toggleStar(project.id)"
        />
        <!-- 项目名（含搜索命中高亮分段；长名单行省略，完整名称见 tooltip） -->
        <span
          class="gp-card-name"
          :title="project.name"
        ><template
          v-for="(seg, i) in nameSegments"
          :key="i"
        ><span
          v-if="seg.hit"
          class="gp-hl"
        >{{ seg.text }}</span><template v-else>{{ seg.text }}</template></template></span>
        <!-- 归档角标："归档"（悬停："已归档"；反色实底由共享 Tag 的 contrast + fill 承担） -->
        <Tag
          v-if="project.archived"
          class="gp-archived-tag"
          variant="contrast"
          fill
          size="xsmall"
          icon="archiveOutline"
          :content="i18n.archivedShort"
          :title="i18n.archivedTitle"
        />
        <!-- 脚本运行角标：点击直达工作区脚本面板 -->
        <ScriptRunningBadge
          :project-id="project.id"
          :i18n="i18n"
          @open="emit('openScripts')"
        />
      </div>
      <!-- 项目路径行：路径 + 多设备路径角标（"已配置 {0} 个设备路径"）+ 活跃度（悬停："长时间未活动，建议归档"） -->
      <div
        class="gp-card-path"
        :title="project.path"
      >
        <Icon
          icon="mdi:folder-outline"
          height="11"
          class="gp-path-icon"
        />
        <span class="gp-path-text">{{ project.path }}</span>
        <span
          v-if="project.localPaths?.length"
          class="gp-multi-path-badge"
          :title="i18n.devicePathsCount.replace('{0}', String(project.localPaths.length + 1))"
        >+{{ project.localPaths.length }}{{ i18n.pathsSuffix }}</span>
        <span
          v-if="project.lastActivity"
          class="gp-activity"
          :class="`gp-act-${activityLevel(project.lastActivity)}`"
          :title="activityLevel(project.lastActivity) === 'dead' ? i18n.inactiveHint : ''"
        >
          <Icon
            icon="mdi:clock-outline"
            height="12"
          />
          <!-- 相对活动时间："刚刚 / N分钟前 / N天前…" -->
          {{ relativeTime(project.lastActivity, i18n) }}
        </span>
      </div>
      <!-- 必需文档缺失提示（独立于 Markdown 徽章行，紧凑密度下仍然保留） -->
      <ProjectDocWarnings
        :missing="missingDocs"
        :i18n="i18n"
      />
      <!-- Markdown 文件标识（前 3 个直接展示，其余折叠为 "+N" 按钮，点击展开/收起） -->
      <div
        v-if="mdFiles.length"
        class="gp-md-files"
      >
        <!-- 文件徽章（点击预览，tooltip："预览 <文件名>"） -->
        <Button
          v-for="f in visibleMdFiles"
          :key="f.name"
          class="gp-md-badge"
          :class="`gp-md-badge--${f.variant}`"
          variant="ghost"
          text
          size="xsmall"
          dense
          :title="i18n.previewFileTitle.replace('{0}', f.name)"
          @click.stop="ops.openMarkdownPreview(project, f.name)"
        >
          {{ getMdLabel(f.name, f.variant) }}
        </Button>
        <!-- 折叠按钮（tooltip：展开/收起其余 Markdown 文件；展开态由 .expanded 提供描边强调） -->
        <Button
          v-if="hiddenMdCount > 0"
          class="gp-md-more"
          :class="{ expanded: mdExpanded }"
          variant="ghost"
          text
          size="xsmall"
          dense
          :title="mdExpanded
            ? i18n.mdFilesCollapse
            : i18n.mdFilesExpand.replace('{0}', String(hiddenMdCount))"
          @click.stop="mdExpanded = !mdExpanded"
        >
          <!-- 折叠时显示"+N"表示还有 N 个；展开后只留"−"（不再复述隐藏数，避免"展开后仍显示 -N"的歧义） -->
          {{ mdExpanded ? "−" : `+${hiddenMdCount}` }}
        </Button>
      </div>
      <!-- 分支行（悬停："当前分支"/"切换到 {0}"）：当前分支先由 pushStatus 渲染，
           分支列表懒加载就绪后再补上可切换项，避免点击卡片后分支名从远程区"跳"到这里 -->
      <div
        v-if="branchRowVisible"
        class="gp-branch-row"
      >
        <Icon
          icon="mdi:source-branch"
          height="12"
        />
        <!-- 分支列表尚未加载：当前分支只读占位（与选中态同观感，但不可点击） -->
        <span
          v-if="!branches.length"
          class="gp-branch-current"
          :title="i18n.currentBranch"
        >{{ currentBranch }}</span>
        <Button
          v-for="b in visibleBranches"
          :key="b.name"
          class="gp-branch-tag"
          :class="{ current: b.current }"
          variant="ghost"
          text
          size="xsmall"
          dense
          :icon="b.current ? 'check' : undefined"
          icon-position="right"
          :loading="switchingBranch === b.name"
          :disabled="switchingBranch !== '' || b.current"
          :title="b.current ? i18n.currentBranch : i18n.switchToBranch.replace('{0}', b.name)"
          @click="handleSwitchBranch(b)"
        >
          {{ b.name }}
        </Button>
        <!-- 折叠按钮（tooltip："展开其余 N 个分支" / "收起分支列表"） -->
        <Button
          v-if="hiddenBranchCount > 0"
          class="gp-branch-more"
          variant="ghost"
          text
          size="xsmall"
          dense
          :title="branchesExpanded
            ? i18n.branchesCollapse
            : i18n.branchesExpand.replace('{0}', String(hiddenBranchCount))"
          @click.stop="branchesExpanded = !branchesExpanded"
        >
          {{ branchesExpanded ? "−" : `+${hiddenBranchCount}` }}
        </Button>
        <!-- 分支管理（tooltip："管理分支"）：打开弹窗删除非当前分支 -->
        <Button
          v-if="branches.length"
          class="gp-branch-manage-btn"
          variant="ghost"
          text
          size="xsmall"
          dense
          icon="cogOutline"
          :title="i18n.branchManage"
          :aria-label="i18n.branchManage"
          @click.stop="branchManageVisible = true"
        />
      </div>
      <!-- 项目标签（前 3 个直接展示，其余折叠为 "+N"；筛选入口在列表工具栏） -->
      <div
        v-if="project.tags?.length"
        class="gp-card-tags"
      >
        <Icon
          icon="mdi:tag-outline"
          height="11"
        />
        <Tag
          v-for="t in visibleTags"
          :key="t"
          size="xsmall"
          variant="secondary"
          :content="t"
          :title="t"
        />
        <Button
          v-if="hiddenTagCount > 0"
          class="gp-tag-more"
          variant="ghost"
          text
          size="xsmall"
          dense
          :title="tagsExpanded ? i18n.mdFilesCollapse : i18n.tagsExpand.replace('{0}', String(hiddenTagCount))"
          @click.stop="tagsExpanded = !tagsExpanded"
        >
          {{ tagsExpanded ? "−" : `+${hiddenTagCount}` }}
        </Button>
      </div>
      <!-- 备注 -->
      <div
        v-if="project.note"
        class="gp-card-note"
        :title="project.note"
      >
        <Icon
          icon="mdi:note-text-outline"
          height="12"
        />
        <span>{{ project.note }}</span>
      </div>
    </div>
    <!-- 操作按钮区（平台链接/IDE/浏览文件/编辑/Git配置/删除，自包含 services/menu；分类调整在编辑项目弹窗内） -->
    <CardHeaderActions
      :project="project"
      :open-workspace-files="openWorkspaceFiles"
      @open-reflog="emit('openReflog')"
    />

    <!-- 分支管理弹窗（新建 / 重命名 / 设置上游 / 删除非当前分支） -->
    <BranchManageDialog
      v-model:visible="branchManageVisible"
      :project="project"
      :branches="branches"
      @create="openBranchCreate"
      @merge="openMerge"
      @compare="openCompare"
    />
    <!-- 新建分支弹窗与管理弹窗平级渲染：嵌套 Dialog 会叠两层遮罩 -->
    <BranchCreateDialog
      v-model:visible="branchCreateVisible"
      :project="project"
    />
    <!-- 合并确认弹窗（同样平级） -->
    <MergeDialog
      v-model:visible="mergeVisible"
      :project="project"
      :branch="mergeBranchName"
    />
    <!-- 分支对比弹窗（默认基线为当前分支，打开后可在弹窗内切换 ref） -->
    <CompareDialog
      v-model:visible="compareVisible"
      :project="project"
      :base="compareBase"
      :target="compareBranchName"
    />
  </div>
</template>

<script setup lang="ts">
// gitPush 项目卡片顶栏信息区（操作按钮区委托 CardHeaderActions，共享数据经 CARD_SERVICES_KEY 注入）
import type { BranchInfo, GitProject } from "../../types"
import { getMdLabel, type MdFileEntry } from "../../composables/useMarkdownFiles"
import type { RequiredRootDoc } from "../../composables/useMarkdownFiles"
import { Icon } from "@iconify/vue"
import { computed, ref } from "vue"
import { activityLevel, highlightSegments, relativeTime } from "../../utils"
import { useCardServices } from "../../composables/useCardServices"
import ScriptRunningBadge from "./ScriptRunningBadge.vue"
import Button from "@/components/Button.vue"
import Tag from "@/components/Tag.vue"
import BranchManageDialog from "./BranchManageDialog.vue"
import BranchCreateDialog from "./BranchCreateDialog.vue"
import MergeDialog from "./MergeDialog.vue"
import CompareDialog from "./CompareDialog.vue"
import CardHeaderActions from "./CardHeaderActions.vue"
import ProjectDocWarnings from "./ProjectDocWarnings.vue"

const props = defineProps<{
  project: GitProject
  /** 卡内自持分支列表（编排层 useCardData 派生传入） */
  branches: BranchInfo[]
  /** 当前分支名（pushStatus 派生；分支列表懒加载就绪前用于占位展示） */
  currentBranch?: string
  /** 卡内自持 Markdown 文件标识（编排层 useCardData 派生传入） */
  mdFiles: MdFileEntry[]
  /** 根目录缺失的必需文档（只有扫描成功时才可能非空） */
  missingDocs: RequiredRootDoc[]
  /** 打开工作区文件浏览器（编排层持有弹窗状态） */
  openWorkspaceFiles: () => void
  /** 手风琴模式下是否显示「收起」按钮（展开态） */
  collapsible?: boolean
}>()

const emit = defineEmits<{
  toggleCollapse: []
  /** 打开 Reflog 浏览器（继续上抛给卡片编排层） */
  openReflog: []
  /** 打开工作区并展开脚本面板（卡片运行角标） */
  openScripts: []
}>()

const { services } = useCardServices(() => props.project)
const { shared, ops } = services
const i18n = shared.i18n
const searchQuery = shared.searchQuery

/** 项目名搜索高亮分段（按当前 searchQuery 切分） */
const nameSegments = computed(() => highlightSegments(props.project.name, searchQuery.value))

// ── Markdown 徽章折叠（文件过多时默认只展示高优先级的前 3 个，其余折叠）──
/** 默认直接展示的徽章数量上限 */
const MD_VISIBLE_LIMIT = 3
/** 是否已展开全部 Markdown 徽章 */
const mdExpanded = ref(false)
/** 实际展示的徽章列表（折叠时仅前 N 个，mdFiles 已按 README→AGENTS→CLAUDE→CODEBUDDY→其他 排序） */
const visibleMdFiles = computed(() =>
  mdExpanded.value ? props.mdFiles : props.mdFiles.slice(0, MD_VISIBLE_LIMIT),
)
/** 被折叠的 Markdown 文件数量（<=0 时不显示折叠按钮） */
const hiddenMdCount = computed(() => props.mdFiles.length - MD_VISIBLE_LIMIT)

// ── 项目标签折叠（与 MD 徽章同款：默认展示前 3 个）──
/** 默认直接展示的标签数量上限 */
const TAG_VISIBLE_LIMIT = 3
/** 是否已展开全部标签 */
const tagsExpanded = ref(false)
/** 实际展示的标签列表 */
const visibleTags = computed(() => {
  const tags = props.project.tags ?? []
  return tagsExpanded.value ? tags : tags.slice(0, TAG_VISIBLE_LIMIT)
})
/** 被折叠的标签数量（<=0 时不显示折叠按钮） */
const hiddenTagCount = computed(() => (props.project.tags?.length ?? 0) - TAG_VISIBLE_LIMIT)

// ── 分支列表折叠（与 MD 徽章 / 标签同规则：默认只展示前 N 个）──
/** 默认直接展示的分支数量上限 */
const BRANCH_VISIBLE_LIMIT = 4
/** 是否已展开全部分支 */
const branchesExpanded = ref(false)
/** 当前分支置顶后的顺序：折叠时不能把当前分支藏进「+N」里 */
const orderedBranches = computed(() => {
  const current = props.branches.find((b) => b.current)
  return current ? [current, ...props.branches.filter((b) => b !== current)] : props.branches
})
/** 实际展示的分支列表（折叠时仅前 N 个） */
const visibleBranches = computed(() =>
  branchesExpanded.value
    ? orderedBranches.value
    : orderedBranches.value.slice(0, BRANCH_VISIBLE_LIMIT),
)
/** 被折叠的分支数量（<=0 时不显示折叠按钮） */
const hiddenBranchCount = computed(() => Math.max(0, props.branches.length - BRANCH_VISIBLE_LIMIT))
/** 分支行是否展示：分支列表就绪，或已有当前分支可先占位（不再等点击卡片才出现） */
const branchRowVisible = computed(() => props.branches.length > 0 || !!props.currentBranch)

// ── 分支切换（切分支含 checkout + 两次状态重载，耗时可达数秒）──
/** 正在切换的目标分支名（空串 = 空闲）；用于按钮转圈与防重复提交 */
const switchingBranch = ref("")

/** 分支管理弹窗开关 */
const branchManageVisible = ref(false)
const branchCreateVisible = ref(false)
const mergeVisible = ref(false)
/** 待合并进当前分支的源分支 */
const mergeBranchName = ref("")
const compareVisible = ref(false)
  /** 对比目标分支（默认基线为当前分支，打开后可在弹窗内切换 ref） */
const compareBranchName = ref("")
/** 对比默认基线：pushStatus 分支未就绪时，用已加载的分支列表当前项兜底 */
const compareBase = computed(() =>
  props.currentBranch || orderedBranches.value.find((branch) => branch.current)?.name || "",
)

/** 从管理弹窗切到新建弹窗：先关管理，避免两层遮罩叠在一起 */
function openBranchCreate() {
  branchManageVisible.value = false
  branchCreateVisible.value = true
}

/** 从管理弹窗切到合并确认弹窗（同样先关管理） */
function openMerge(branch: string) {
  branchManageVisible.value = false
  mergeBranchName.value = branch
  mergeVisible.value = true
}

/** 从管理弹窗切到对比弹窗 */
function openCompare(branch: string) {
  branchManageVisible.value = false
  compareBranchName.value = branch
  compareVisible.value = true
}

/**
 * 切换分支：置位在途标记 → 等待 → 复位。
 * 原先直接调 ops.switchBranch 且按钮无 loading/disabled，切换期间按钮照常可点，
 * 快速双击会排出两次 git checkout。此处用卡片本地标记收口（无需为一次性操作新增全局 Record）。
 * switchBranch 内部不吞异常，而本处理器由 click 直接调用（无人 await），
 * 故必须自捕获：失败反馈由 useGitOps 侧 toast/输出框统一给出，这里只需避免未处理的 Promise 拒绝。
 */
async function handleSwitchBranch(branch: BranchInfo) {
  if (branch.current || switchingBranch.value) return
  switchingBranch.value = branch.name
  try {
    await ops.switchBranch(props.project.id, branch.name)
  } catch {
    // 失败反馈已在 ops.switchBranch 内上报（toast + 输出框），此处仅收口拒绝
  } finally {
    switchingBranch.value = ""
  }
}
</script>

<style lang="scss">
@use "../../styles/CardHeader.scss";
</style>
