<!-- gitPush BFG 历史清理向导弹窗（自包含：策略表单 → 前置检查 → 执行 → 结果，调 manager 完成 CRUD） -->
<template>
  <Teleport to="body">
    <div
      class="gp-mask"
      @click.self="onMaskClick"
    >
      <!-- 执行阶段加 --fill：整窗高度给实时日志（见 RepoCleanWizard.scss） -->
      <div
        class="gp-dialog grcp-wizard"
        :class="{ 'grcp-wizard--fill': phase === 'running' }"
      >
        <div class="gp-dialog-header">
          <!-- 弹窗标题："历史清理（BFG）" -->
          <span class="gp-dialog-title">{{ i18n.bfgTitle }}</span>
          <Button
            variant="ghost"
            size="xsmall"
            dense
            icon="close"
            :disabled="running"
            :aria-label="i18n.close"
            @click="$emit('close', bfgCompleted)"
          />
        </div>

        <div class="gp-dialog-body">
          <!-- ── 阶段 1：策略表单 ── -->
          <template v-if="phase === 'plan'">
            <!-- 项目信息 -->
            <div class="grcp-wizard-meta">
              <span class="grcp-wizard-project">{{ project.name }}</span>
              <Icon
                icon="mdi:shield-lock-outline"
                height="12"
              />
            </div>

            <!-- 清理策略 -->
            <div class="grcp-wizard-block">
              <!-- 区块标签："清理策略" -->
              <label class="gp-label">{{ i18n.bfgStrategy }}</label>

              <!-- 预填删除：说明「按文件名」匹配与同名连带删除（单文件 / 批量两种提示） -->
              <template v-if="presetPaths.length > 0">
                <div
                  class="grcp-wizard-note"
                  :title="presetPaths.join('\n')"
                >
                  <Icon
                    icon="mdi:file-remove-outline"
                    height="12"
                  />
                  <span
                    v-if="presetPaths.length > 1"
                    class="grcp-backup-path"
                  >{{ fmtTemplate(i18n.bfgPresetDeleteHintMulti, presetGlobCount, presetPathsSample) }}</span>
                  <span
                    v-else
                    class="grcp-backup-path"
                  >{{ fmtTemplate(i18n.bfgPresetDeleteHint, presetFileName, presetPaths[0]) }}</span>
                </div>
                <div
                  v-if="preset?.fromInHead"
                  class="grcp-wizard-warning grcp-wizard-warning--danger"
                >
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgPresetInHead }}</span>
                </div>
              </template>

              <!-- 产物目录规则带入：按目录名整目录删除，风险需显式提示 -->
              <template v-if="presetFolderGlobs.length > 0">
                <div
                  class="grcp-wizard-note"
                  :title="presetFolderGlobs.join('、')"
                >
                  <Icon
                    icon="mdi:folder-remove-outline"
                    height="12"
                  />
                  <span class="grcp-backup-path">{{ fmtTemplate(i18n.bfgPresetFolderHint, presetFolderGlobs.join("、")) }}</span>
                </div>
                <div class="grcp-wizard-warning">
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgPresetFolderRisk }}</span>
                </div>
              </template>

              <!-- 敏感信息扫描带入的规则：只展示脱敏摘要；原文只在 preset 里，执行时才进临时文件 -->
              <div
                v-if="secretSummary"
                class="grcp-wizard-block"
              >
                <label class="gp-label">{{ i18n.bfgSecretRulesTitle }}</label>
                <div class="grcp-wizard-note">
                  <Icon
                    icon="mdi:shield-key"
                    height="12"
                  />
                  <span>{{ fmtTemplate(i18n.bfgSecretRulesSummary, secretSummary.total, secretSummary.replaceCount, secretSummary.deleteCount) }}</span>
                </div>
                <ul
                  v-if="secretSummary.items?.length"
                  class="grcp-secret-plan-preview"
                >
                  <li
                    v-for="(item, index) in secretSummary.items"
                    :key="`${index}:${item.label}:${item.masked}`"
                  >
                    <span class="grcp-secret-plan-preview-main">
                      <span class="grcp-secret-plan-preview-label">{{ item.label }}</span>
                      <code>{{ item.masked }}</code>
                      <span
                        v-if="item.occurrences"
                        class="grcp-secret-plan-preview-muted"
                      >{{ fmtTemplate(i18n.repoCleanSecretOccurrences, item.occurrences) }}</span>
                      <span
                        v-if="item.inHead"
                        class="grcp-secret-plan-preview-inhead"
                      >{{ i18n.repoCleanSecretInHead }}</span>
                    </span>
                    <span
                      v-if="item.action === 'replace'"
                      class="grcp-secret-plan-preview-change"
                    >{{ i18n.repoCleanSecretModeReplace }} →
                      <code>{{ item.replacement }}</code>
                    </span>
                    <span
                      v-else
                      class="grcp-secret-plan-preview-change"
                    >{{ i18n.repoCleanSecretModeDelete }}</span>
                  </li>
                </ul>
                <div
                  v-else
                  class="grcp-wizard-note"
                >
                  <Icon
                    icon="mdi:lock-outline"
                    height="12"
                  />
                  <span class="grcp-backup-path">{{ secretSamplesText }}</span>
                </div>
                <p class="grcp-wizard-recommend-hint">
                  {{ i18n.bfgSecretRulesNote }}
                </p>
                <div class="grcp-wizard-warning grcp-wizard-warning--danger">
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgSecretWarnRotate }}</span>
                </div>
                <div
                  v-if="secretSummary.inHeadCount > 0"
                  class="grcp-wizard-warning grcp-wizard-warning--danger"
                >
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ fmtTemplate(i18n.bfgSecretWarnInHead, secretSummary.inHeadCount) }}</span>
                </div>
                <div
                  v-if="secretSummary.deleteCount > 0"
                  class="grcp-wizard-warning"
                >
                  <Icon
                    icon="mdi:alert-circle-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgSecretWarnDeleteByName }}</span>
                </div>
              </div>

              <!-- 推荐计划：按体积清理（默认项，覆盖最常见的「把所有大文件清掉」） -->
              <div class="grcp-wizard-recommend">
                <div class="grcp-wizard-recommend-title">
                  <Icon
                    icon="mdi:star-outline"
                    height="12"
                  />
                  <span>{{ i18n.bfgRecommendTitle }}</span>
                </div>
                <!-- 大文件阈值 -->
                <div class="grcp-wizard-field grcp-wizard-field--inline">
                  <!-- 字段标签："清理大于此体积的文件" -->
                  <span class="grcp-wizard-field-label">{{ i18n.bfgStripBigger }}</span>
                  <Select
                    v-model="stripMb"
                    class="grcp-wizard-select"
                    size="small"
                    :options="stripOptions"
                  />
                </div>
                <p
                  v-if="scanResult"
                  class="grcp-wizard-recommend-hint"
                >{{ fmtTemplate(i18n.bfgRecommendHint, thresholdMb, scanResult.oversizedCount, formatBytes(scanResult.oversizedBytes, 1)) }}</p>
              </div>

              <!-- 高级规则：默认折叠，展开后才显示手写 glob / 文本替换 -->
              <button
                type="button"
                class="grcp-wizard-advanced-toggle"
                @click="showAdvanced = !showAdvanced"
              >
                <Icon
                  :icon="showAdvanced ? 'mdi:chevron-up' : 'mdi:chevron-down'"
                  height="12"
                />
                <span>{{ i18n.bfgAdvancedToggle }}</span>
              </button>

              <template v-if="showAdvanced">
                <!-- 删除文件 glob（逗号分隔） -->
                <div class="grcp-wizard-field">
                  <!-- 字段标签："按名称删除文件（逗号分隔 glob，如 id_rsa, *.log）" -->
                  <span class="grcp-wizard-field-label">{{ i18n.bfgDeleteFiles }}</span>
                  <Input
                    v-model="deleteFiles"
                    size="small"
                    :placeholder="i18n.bfgDeleteFilesPlaceholder"
                  />
                </div>

                <!-- 删除文件夹 glob（逗号分隔） -->
                <div class="grcp-wizard-field">
                  <!-- 字段标签："按名称删除文件夹（逗号分隔 glob，如 .svn, node_modules）" -->
                  <span class="grcp-wizard-field-label">{{ i18n.bfgDeleteFolders }}</span>
                  <Input
                    v-model="deleteFolders"
                    size="small"
                    :placeholder="i18n.bfgDeleteFoldersPlaceholder"
                  />
                </div>

                <!-- 敏感文本替换规则（每行一条） -->
                <div class="grcp-wizard-field">
                  <!-- 字段标签："敏感文本替换规则（每行一条，支持 原文==>替换值 与 regex: 前缀）" -->
                  <span class="grcp-wizard-field-label">{{ i18n.bfgReplaceRules }}</span>
                  <textarea
                    v-model="replaceText"
                    class="grcp-wizard-textarea"
                    rows="4"
                    :placeholder="i18n.bfgReplaceRulesPlaceholder"
                  />
                </div>
              </template>

              <!-- 清理前刷新远程：可选（默认关）。不勾就不联网，检查阶段直接按本地已有远程引用判定 -->
              <div
                v-if="hasConfiguredRemotes"
                class="grcp-wizard-field grcp-wizard-field--inline grcp-wizard-opt"
                :title="i18n.bfgRefreshBeforeCheckTip"
              >
                <Checkbox
                  binary
                  size="xsmall"
                  :model-value="refreshBeforeCheck"
                  :label="i18n.bfgRefreshBeforeCheck"
                  @update:model-value="refreshBeforeCheck = !!$event"
                />
              </div>

              <!-- 清理前自动备份：可选（默认开）。取消后不生成 bundle，且收尾会就地清掉 reflog → 旧历史无法找回 -->
              <div
                class="grcp-wizard-field grcp-wizard-field--inline grcp-wizard-opt"
                :title="i18n.bfgAutoBackupTip"
              >
                <Checkbox
                  binary
                  size="xsmall"
                  :model-value="autoBackup"
                  :label="i18n.bfgAutoBackup"
                  @update:model-value="autoBackup = !!$event"
                />
              </div>
            </div>

            <!-- 取消备份是「放弃唯一本地恢复点」：紧贴复选框给危险提示，不能等到结果页才说 -->
            <div
              v-if="!autoBackup"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgNoBackupWarn }}</span>
            </div>

            <!-- 策略为空提示 -->
            <div
              v-if="!hasAnyStrategy"
              class="grcp-wizard-warning"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgEmptyPlan }}</span>
            </div>
          </template>

          <!-- ── 阶段 2：前置检查 ── -->
          <template v-else-if="phase === 'check'">
            <!-- 首次进入：Java/jar 探测（勾了「清理前刷新远程」时还有 fetch --prune）在跑，先给一行 loading，避免先闪一排红叉 -->
            <div
              v-if="checking"
              class="gp-loading"
            >
              <Loader />
              <span class="gp-loading-text">{{ remoteCheck.state === 'loading' ? i18n.bfgCheckRemoteLoading : i18n.bfgChecks }}</span>
              <!-- 刷新只是可选前置：网络卡住时允许就地跳过，按本地已有引用继续检查 -->
              <Button
                v-if="remoteCheck.state === 'loading'"
                variant="ghost"
                size="xsmall"
                dense
                @click="skipRefresh"
              >{{ i18n.bfgSkipRefresh }}</Button>
            </div>

            <template v-else-if="preflight">
              <div class="grcp-wizard-block">
                <!-- 区块标签："执行前检查" -->
                <label class="gp-label">{{ i18n.bfgChecks }}</label>
                <div class="grcp-check-list">
                  <div
                    v-for="item in checkItems"
                    :key="item.key"
                    class="grcp-check-item"
                  >
                    <Icon
                      :icon="checkIcon(item.status)"
                      height="12"
                      :class="`grcp-check-${item.status}`"
                    />
                    <span :title="item.title">{{ item.label }}</span>
                    <!-- 远端校验失败/落后/跳过了刷新时可就地重刷，不必关掉向导重开 -->
                    <Button
                      v-if="item.key === 'remote' && hasConfiguredRemotes && item.status !== 'loading'"
                      variant="ghost"
                      size="xsmall"
                      dense
                      icon="refresh"
                      @click="runChecks({ refresh: true })"
                    >{{ remoteCheck.state === 'skipped' ? i18n.bfgRefreshRemoteNow : i18n.bfgRefreshRemote }}</Button>
                    <!-- jar 缺失时内联下载按钮 -->
                    <Button
                      v-if="item.key === 'jar' && item.status === 'fail' && !jarDownloading"
                      variant="ghost"
                      size="xsmall"
                      dense
                      icon="downloadOutline"
                      @click="downloadJar"
                    >
                      <!-- 按钮文案："下载" -->
                      {{ i18n.bfgDownloadJar }}
                    </Button>
                    <span
                      v-if="item.key === 'jar' && jarDownloading"
                      class="grcp-check-progress"
                    >{{ jarProgress }}%</span>
                  </div>
                </div>
              </div>

              <!-- 取消备份：开始清理前最后一次可见提示（按钮就在页脚，避免用户到结果页才发现没有恢复点） -->
              <div
                v-if="!autoBackup"
                class="grcp-wizard-warning grcp-wizard-warning--danger"
              >
                <Icon icon="mdi:alert-circle-outline" height="12" />
                <span>{{ i18n.bfgNoBackupWarn }}</span>
              </div>
              <!-- 本地落后远端：清理后强推会覆盖远端独有提交 → remote 检查项为 fail，阻断开始清理 -->
              <div
                v-if="freshness.ahead.length > 0"
                class="grcp-wizard-warning grcp-wizard-warning--danger"
                :title="freshness.ahead.map(repoRemoteRefLabel).join('\n')"
              >
                <Icon icon="mdi:alert-circle-outline" height="12" />
                <div class="grcp-remote-stale">
                  <span class="grcp-backup-path">{{ fmtTemplate(i18n.bfgCheckRemoteAheadDetail, freshness.ahead.map(repoRemoteRefLabel).join("、")) }}</span>
                  <span class="grcp-backup-path">{{ i18n.bfgCheckRemoteAheadHint }}</span>
                </div>
              </div>
              <!-- 已分叉：上一轮清理尚未强推时属正常状态，只告警不阻断 -->
              <div
                v-if="freshness.diverged.length > 0"
                class="grcp-wizard-warning"
                :title="freshness.diverged.map(repoRemoteRefLabel).join('\n')"
              >
                <Icon icon="mdi:alert-circle-outline" height="12" />
                <div class="grcp-remote-stale">
                  <span class="grcp-backup-path">{{ fmtTemplate(i18n.bfgCheckRemoteDivergedDetail, freshness.diverged.map(repoRemoteRefLabel).join("、")) }}</span>
                  <span class="grcp-remote-hint">{{ i18n.bfgCheckRemoteDivergedHint }}</span>
                </div>
              </div>
              <!-- fetch 失败：远端状态无法确认，允许继续（强推仍由 --force-with-lease 兜底） -->
              <div
                v-if="configuredFetchErrors.length > 0"
                class="grcp-wizard-warning"
                :title="configuredFetchErrors.map((e) => `${e.remote}: ${e.error}`).join('\n')"
              >
                <Icon icon="mdi:cloud-off-outline" height="12" />
                <span class="grcp-backup-path">{{ fmtTemplate(i18n.bfgCheckRemoteFetchDetail, configuredFetchErrors.map((e) => `${e.remote}: ${e.error}`).join("；")) }}</span>
              </div>
              <div
                v-else-if="hasConfiguredRemotes && remoteCheck.state === 'ok' && !checkCoverage"
                class="grcp-wizard-warning"
              >
                <Icon icon="mdi:alert-circle-outline" height="12" />
                <span>{{ i18n.bfgCheckRemoteUnavailable }}</span>
              </div>

              <!-- 破坏性警告 -->
              <div class="grcp-wizard-warning grcp-wizard-warning--danger">
                <Icon icon="mdi:alert-circle-outline" height="12" />
                <span>{{ i18n.bfgWarnDestructive }}</span>
              </div>
              <div class="grcp-wizard-warning">
                <Icon icon="mdi:shield-lock-outline" height="12" />
                <span>{{ i18n.bfgWarnHeadProtected }}</span>
              </div>
            </template>

            <!-- 检查项本身没取到（git 命令失败）：给出原因与重试入口，不能让按钮永久灰着 -->
            <div
              v-else
              class="grcp-wizard-warning grcp-wizard-warning--danger"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ actionError || i18n.bfgChecks }}</span>
              <Button
                variant="ghost"
                size="xsmall"
                dense
                icon="refresh"
                @click="runChecks()"
              >{{ i18n.bfgRefreshRemoteNow }}</Button>
            </div>
          </template>

          <!-- ── 阶段 3：执行中 ── -->
          <template v-else-if="phase === 'running'">
            <!-- 清理步骤条（取消「清理前自动备份」时少一步，见 cleanStepsOf） -->
            <div class="grcp-steps">
              <div
                v-for="(step, i) in steps"
                :key="step.key"
                class="grcp-step"
                :class="{ 'is-active': i === stepIndex, 'is-done': i < stepIndex }"
              >
                <Icon
                  :icon="i < stepIndex ? 'mdi:check-circle-outline' : 'mdi:circle-outline'"
                  height="12"
                />
                <!-- 步骤名："备份/镜像克隆/BFG 重写/压缩/回写" -->
                <span>{{ i18n[step.labelKey] }}</span>
              </div>
            </div>
            <!-- 实时日志 -->
            <CloneLogPanel
              :lines="log.lines.value"
              :running="true"
              :i18n="i18n"
            />
          </template>

          <!-- ── 阶段 4：结果 ── -->
          <template v-else>
            <!-- 前后体积对比（共享 StatCardGrid，消除手写 .grcp-result-card 重复） -->
            <StatCardGrid
              :min-width="90"
              :cards="resultCards"
            />

            <!-- 本地/远端两态：BFG 只重写本地；「已同步」必须同时满足当前分支推送成功 + 无残留远端分支 -->
            <div class="grcp-state-bar">
              <span class="grcp-state grcp-state--ok">
                <Icon icon="mdi:check-circle-outline" height="12" />
                <span>{{ i18n.bfgLocalStateDone }}</span>
              </span>
              <span
                class="grcp-state"
                :class="!hasAnyRemote ? 'grcp-state--muted' : remoteFullySynced ? 'grcp-state--ok' : 'grcp-state--warn'"
              >
                <Icon
                  :icon="!hasAnyRemote ? 'mdi:cloud-outline' : remoteFullySynced ? 'mdi:check-circle-outline' : 'mdi:alert-circle-outline'"
                  height="12"
                />
                <span>{{ remoteStateText }}</span>
              </span>
            </div>

            <!-- 敏感信息清理后的硬性提醒：清理不等于吊销，必须让旧密钥失效 -->
            <div
              v-if="secretSummary"
              class="grcp-wizard-note"
            >
              <Icon
                icon="mdi:shield-key"
                height="12"
              />
              <span>{{ fmtTemplate(i18n.bfgSecretResultHint, secretSummary.total) }}</span>
            </div>

            <!-- 远端仍与本地不一致：BFG 只重写本地分支，强推当前分支覆盖不到其余分支 -->
            <div
              v-if="hasAnyRemote && staleRefs.length > 0"
              class="grcp-wizard-warning"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <div class="grcp-remote-stale">
                <span>{{ fmtTemplate(i18n.bfgRemoteStaleList, staleRefs.length) }}</span>
                <span
                  class="grcp-backup-path"
                  :title="staleRefs.map(repoRemoteRefLabel).join('\n')"
                >{{ staleRefs.map(repoRemoteRefLabel).join("、") }}</span>
                <span
                  v-if="remoteOnlyRefs.length > 0"
                  class="grcp-remote-hint"
                >{{ fmtTemplate(i18n.bfgRemoteOnlyHint, remoteOnlyRefs.length, remoteOnlyCommands) }}</span>
                <Button
                  v-if="staleLocalBranches.length > 0"
                  variant="ghost"
                  size="xsmall"
                  dense
                  icon="cloudUpload"
                  :loading="forcePushing || finalizing"
                  :disabled="forcePushing || finalizing"
                  @click="forcePushBranches"
                >{{ fmtTemplate(i18n.bfgPushBranches, staleLocalBranches.length) }}</Button>
              </div>
            </div>
            <div
              v-if="hasAnyRemote && remoteCoverage && remoteCoverage.tags.length > 0"
              class="grcp-wizard-note"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgRemoteTagHint }}</span>
            </div>

            <!-- 备份路径（中性信息：已安全备份。bundle 在应用数据目录，不在 .git 内） -->
            <div
              v-if="resultData?.backupPath"
              class="grcp-wizard-note"
              :title="resultData?.backupPath"
            >
              <Icon icon="mdi:content-save-edit-outline" height="12" />
              <span class="grcp-backup-path">{{ i18n.bfgBackupPath }}: {{ resultData?.backupPath }}</span>
              <Button
                v-if="resultData?.backupPath"
                variant="ghost"
                size="xsmall"
                dense
                icon="folderOpen"
                @click="openBackupLocation"
              >{{ i18n.bfgOpenBackupDir }}</Button>
            </div>

            <!-- 本次刻意没备份：不能只留一条空路径，必须明确说清「旧历史无法本地恢复」 -->
            <div
              v-else-if="resultData"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgNoBackupResult }}</span>
            </div>
            <!-- HEAD 保护复查：BFG 默认保护最新提交，目标文件若还在 HEAD 里就压根没被清 -->
            <div
              v-if="headResidue?.unavailable"
              class="grcp-wizard-warning"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgHeadResidueUnavailable }}</span>
            </div>
            <div
              v-else-if="headResidue"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
              :title="headResidue.sample.join('\n')"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ fmtTemplate(i18n.bfgHeadResidueWarn, headResidue.count) }}</span>
            </div>

            <!-- BFG 未改写任何提交：退出码 0，但历史/体积没变（规则没命中或目录名大小写不符） -->
            <div
              v-if="resultData?.noop"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgOutputNoop }}</span>
            </div>

            <!-- BFG 内部报错（对象写盘失败等）：BFG 退出码仍为 0，必须显式提示重跑 -->
            <div
              v-if="resultData?.warnings"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
              :title="resultData.warnings.sample.join('\n')"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ fmtTemplate(i18n.bfgOutputWarn, resultData.warnings.count) }}</span>
            </div>

            <!-- 引用已回写成功、但收尾没做完：不能显示成「清理失败」，也不能让用户重复清理 -->
            <div
              v-if="resultData?.postCleanWarnings?.length"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
              :title="resultData.postCleanWarnings.join('\n')"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ fmtTemplate(i18n.bfgPostCleanPartial, resultData.postCleanWarnings.join("；")) }}</span>
            </div>

            <!-- 收尾 fetch 失败：进入结果页而不是只闪一下页脚（否则重扫才发现远端还是旧的） -->
            <div
              v-if="fetchErrors.length > 0"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
              :title="fetchErrors.map((e) => `${e.remote}: ${e.error}`).join('\n')"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ fmtTemplate(i18n.bfgFinalizeFetchFailed, fetchErrors.map((e) => e.remote).join(", ")) }}</span>
            </div>

            <!-- 强推逐平台结果（替换原先「结果见上方提示」这句指向不存在内容的话） -->
            <div
              v-if="pushResults.length > 0"
              class="grcp-push-results"
            >
              <div class="grcp-push-title">{{ i18n.bfgPushResultTitle }}</div>
              <div
                v-for="row in pushResults"
                :key="row.key"
                class="grcp-push-row"
                :class="{ 'is-failed': !row.ok && !row.skipped, 'is-skipped': row.skipped }"
              >
                <span class="grcp-push-platform">{{ row.label }}</span>
                <span class="grcp-push-status">{{ pushStatusText(row) }}</span>
              </div>
            </div>

            <!-- 强推提示（远端仍有旧历史时出现） -->
            <div
              v-if="hasAnyRemote && !remoteFullySynced"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ i18n.bfgWarnForcePushAfter }}</span>
            </div>
            <!-- 强推的安全网：清理期间远端若又出现新提交，lease 会拒绝而不是覆盖 -->
            <div
              v-if="hasAnyRemote && !remoteFullySynced"
              class="grcp-wizard-note"
            >
              <Icon icon="mdi:shield-lock-outline" height="12" />
              <span>{{ i18n.bfgForcePushLeaseHint }}</span>
            </div>

            <!-- 执行/收尾实时日志（保留清理过程输出，收尾 fetch/gc 追加显示） -->
            <CloneLogPanel
              :lines="log.lines.value"
              :running="finalizing"
              :i18n="i18n"
              @clear="log.clear"
            />
          </template>
        </div>

        <div class="gp-dialog-footer">
          <!-- 底部提示（结果阶段显示各阶段耗时） -->
          <span
            class="grcp-wizard-hint"
            :title="footerHint"
          >{{ footerHint }}</span>
          <div class="gp-grow" />

          <!-- 阶段 1：下一步 -->
          <Button
            v-if="phase === 'plan'"
            variant="primary"
            size="xsmall"
            dense
            :disabled="!hasAnyStrategy"
            @click="runChecks()"
          >
            <!-- 按钮文案："下一步" -->
            {{ i18n.bfgNext }}
          </Button>

          <!-- 阶段 2：返回 + 开始清理（红色危险按钮） -->
          <template v-if="phase === 'check'">
            <Button
              variant="ghost"
              size="xsmall"
              dense
              @click="backToPlan"
            >
              <!-- 按钮文案："返回" -->
              {{ i18n.bfgBack }}
            </Button>
            <Button
              variant="danger"
              size="xsmall"
              dense
              icon="databaseRemoveOutline"
              :disabled="!allChecksOk || running"
              @click="startClean"
            >
              <!-- 按钮文案："开始清理" -->
              {{ i18n.bfgStart }}
            </Button>
          </template>

          <!-- 阶段 3：执行中（可取消；取消会 kill bfg，回写事务保证引用不出现半套） -->
          <template v-else-if="phase === 'running'">
            <Button
              variant="ghost"
              size="xsmall"
              dense
              icon="close"
              @click="cancelClean"
            >
              <!-- 按钮文案："取消清理" -->
              {{ i18n.bfgCancelClean }}
            </Button>
          </template>

          <!-- 阶段 4：强推远端 + 完成（loading 承担转圈与禁用，保宽且自动禁用） -->
          <template v-if="phase === 'result'">
            <Button
              variant="ghost"
              size="xsmall"
              dense
              icon="cloudUpload"
              :loading="forcePushing || finalizing"
              :disabled="forcePushing || finalizing"
              @click="forcePush"
            >
              <!-- 按钮文案："强推远端"/"收尾中…" -->
              {{ finalizing ? i18n.bfgFinalizingBtn : i18n.bfgForcePush }}
            </Button>
            <Button
              variant="primary"
              size="xsmall"
              dense
              :disabled="forcePushing || finalizing"
              @click="onDoneClick"
            >
              <!-- 按钮文案："完成" -->
              {{ i18n.bfgDone }}
            </Button>
          </template>
        </div>
      </div>
    </div>

    <!-- 未强推就点「完成」时的二次确认（远端仍是旧历史，协作者仍能克隆到被清理内容） -->
    <ConfirmDialog
      :visible="genericConfirm.visible"
      :header="genericConfirm.title"
      :message="genericConfirm.message"
      :accept-label="genericConfirm.confirmText"
      :reject-label="i18n.cancel"
      @confirm="doGenericConfirm"
      @cancel="cancelGenericConfirm"
    />
  </Teleport>
</template>

<script setup lang="ts">
// gitPush BFG 历史清理向导弹窗（策略表单 → 前置检查 → 执行 → 结果，自包含调 manager）
import type { GitProject, BfgCleanPlan, BfgCleanResult, RepoCleanWizardPreset, RepoScanResult } from "../../types"
import type { GitPushManager } from "../../GitPushManager"
import type { ProjectQueryScheduler } from "../../types/queryScheduler"
import type { StatCardItem } from "../common/StatCardGrid.vue"
import { Icon } from "@iconify/vue"
import { computed, onBeforeUnmount, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import CloneLogPanel from "../common/CloneLogPanel.vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Input from "@/components/Input.vue"
import Loader from "@/components/Loader.vue"
import Select from "@/components/Select.vue"
import StatCardGrid from "../common/StatCardGrid.vue"
import { formatBytes } from "@/utils/format"
import { checkIcon, useBfgCleanChecks } from "../../composables/useBfgCleanChecks"
import { useBfgCleanResult } from "../../composables/useBfgCleanResult"
import { useCloneLog } from "../../composables/useCloneLog"
import { useDialogClose } from "../../composables/useDialogClose"
import { useGenericConfirm } from "../../composables/useGenericConfirm"
import { fmtTemplate } from "../../utils/i18nFormat"
import { cleanStepsOf, repoRemoteRefLabel, splitGlobList, thresholdOptionsOf } from "../../utils/repoClean"
import { resolveValidPath } from "../../utils/project"

/** 清理阶段标识 */
type Phase = "plan" | "check" | "running" | "result"

const props = defineProps<{
  i18n: Record<string, any>
  manager: GitPushManager
  /** 远程刷新必须走共享调度器，避免向导另起一条 fetch 后其他页面不知道 */
  scheduler: ProjectQueryScheduler
  /** 目标项目（父面板已选中的当前项目） */
  project: GitProject
  /** 父面板当前阈值（默认选中项） */
  thresholdMb: number
  /** 打开时的预填参数（行内删除 / 推荐计划；null/缺省 = 默认阈值计划） */
  preset?: RepoCleanWizardPreset | null
  /** 父面板体检结果（推荐计划摘要用；null = 未体检） */
  scanResult?: RepoScanResult | null
}>()

const emit = defineEmits<{
  /** @param cleaned 本轮是否真的跑完过 BFG 本地重写（父面板据此决定要不要重扫） */
  close: [cleaned: boolean]
}>()

/** 当前阶段 */
const phase = ref<Phase>("plan")
/** 是否执行中（运行中禁用关闭/遮罩点击，防误触中断） */
const running = computed(() => phase.value === "running")

/**
 * 多设备兼容：BFG 全流程用本机实际存在的路径（主路径 → localPaths）。
 * 直接用 props.project.path 时，公司电脑主路径在本机会让 git spawn 报 ENOENT。
 */
const repoPath = computed(() => resolveValidPath(props.project))

// ── 策略表单状态 ──
// 预填优先级：调用方预设 > 父面板阈值。行内删除会显式传 stripBiggerThanMb=0（关闭阈值清理），
// 避免「只想删这一个」却顺带清掉其它大文件。
const stripMb = ref(props.preset?.stripBiggerThanMb ?? props.thresholdMb)
const deleteFiles = ref((props.preset?.deleteFileGlobs ?? []).join(", "))
const deleteFolders = ref((props.preset?.deleteFolderGlobs ?? []).join(", "))
const replaceText = ref("")
/** 高级规则折叠：文件/目录规则已预填时默认展开，让用户看到将要执行的规则 */
const showAdvanced = ref(!!(props.preset?.deleteFileGlobs?.length || props.preset?.deleteFolderGlobs?.length))
/**
 * 清理前是否创建 bundle 全量备份：默认开（安全默认），可在策略页取消。
 *
 * 刻意不持久化：cleanRepo 回写成功后会就地 `reflog expire --now` + `gc --prune=now`，
 * 跳过备份等于放弃唯一的本地恢复点；把「关」记住并带到下一次会话等于替用户做了一个不可逆决定。
 * 与同页的 `refreshBeforeCheck` 保持同一口径（会话级），也不去和父面板共写 git-push-repoclean-prefs。
 */
const autoBackup = ref(true)
/** 本次清理实际执行的步骤（取消备份时摘掉「备份」步，步骤条序号与 onStep 回传同源） */
const steps = computed(() => cleanStepsOf(!autoBackup.value))

/** 行内删除来源文件名（仅用于提示文案；BFG 仍按文件名匹配） */
const presetFileName = computed(() => {
  const p = props.preset?.fromPath ?? ""
  const i = p.lastIndexOf("/")
  return i >= 0 ? p.slice(i + 1) : p
})

/** 预填删除的来源路径集合：批量（fromPaths）优先，其次单文件（fromPath） */
const presetPaths = computed<string[]>(() => {
  const paths = props.preset?.fromPaths
  if (paths && paths.length > 0) return paths
  return props.preset?.fromPath ? [props.preset.fromPath] : []
})
/** 批量提示用的去重 glob 数（与父面板合并后的规则数一致） */
const presetGlobCount = computed(() => new Set(props.preset?.deleteFileGlobs ?? []).size)
/** 产物目录规则带入的目录名（去重；仅提示，实际执行读表单字段） */
const presetFolderGlobs = computed(() => [...new Set(props.preset?.deleteFolderGlobs ?? [])])
/** 批量提示的路径样例（前 3 条，避免长列表撑爆一行） */
const presetPathsSample = computed(() => presetPaths.value.slice(0, 3).join("、"))

/** 敏感信息扫描带入的替换规则（含明文；只并入 plan，不渲染） */
const presetSecretRules = computed(() => props.preset?.secretReplaceRules ?? [])
/** 敏感信息扫描摘要（界面只展示脱敏样例与计数） */
const secretSummary = computed(() => props.preset?.secretSummary ?? null)
/** 脱敏样例一行展示（最多 5 条，超出用省略号） */
const secretSamplesText = computed(() => {
  const summary = secretSummary.value
  if (!summary || summary.samples.length === 0) return ""
  const text = summary.samples.map((sample) => `${sample.label} · ${sample.masked}`).join("；")
  return summary.total > summary.samples.length ? `${text} …` : text
})

/** 大文件阈值选项（0 = 不启用；档位来自共享常量，历史值不在档位内时补一项） */
const stripOptions = computed(() => [
  { value: 0, label: props.i18n.bfgStripDisabled },
  ...thresholdOptionsOf(stripMb.value).map((mb) => ({ value: mb, label: `≥ ${mb} MB` })),
])

/** 是否配置了至少一项策略（含敏感信息扫描带入的规则：此时阈值可能为 0） */
const hasAnyStrategy = computed(() =>
  stripMb.value > 0 || splitGlobList(deleteFiles.value).length > 0
  || splitGlobList(deleteFolders.value).length > 0 || replaceText.value.trim().length > 0
  || presetSecretRules.value.length > 0,
)

// ── 执行/结果状态（逻辑下沉到 useBfgCleanChecks / useBfgCleanResult，本组件只管阶段与模板）──
/** 实时日志（执行/收尾共用同一面板） */
const log = useCloneLog()
/** 页脚提示槽：错误、强推/收尾结果都写这里 */
const actionError = ref("")
/** 清理结果（执行阶段写入、结果页读；收尾后回填 sizeAfter） */
const resultData = ref<BfgCleanResult | null>(null)
/** 本轮是否真的完成过本地重写（决定关闭后父面板是否重扫、以及关闭语义） */
const bfgCompleted = ref(false)
/** 步骤条当前下标（步骤列表由共享 cleanStepsOf 推导，随「是否备份」变化） */
const stepIndex = ref(0)
/** 正在执行的清理控制器：取消按钮与组件卸载时 abort（kill bfg / 后续 git 不再发起） */
let cleanController: AbortController | null = null

/** 通用确认弹窗（强推其余分支 / 未强推就点「完成」） */
const { genericConfirm, showConfirm, doGenericConfirm, cancelGenericConfirm } = useGenericConfirm()

/** 项目以 computed 传入两个 composable：父面板换项目时弹窗会被重建，但仍避免闭包拿到旧对象 */
const projectRef = computed(() => props.project)

const checks = useBfgCleanChecks({
  manager: props.manager,
  refreshRemoteRefs: (projectId, signal) => props.scheduler.refreshRemoteDetailed(projectId, {
    force: true,
    skipRemoteDetection: true,
    signal,
  }),
  i18n: props.i18n,
  repoPath,
  project: projectRef,
  actionError,
})
const {
  preflight,
  jarDownloading,
  jarProgress,
  checking,
  refreshBeforeCheck,
  remoteCheck,
  checkCoverage,
  hasConfiguredRemotes,
  configuredFetchErrors,
  freshness,
  checkItems,
  allChecksOk,
  run: runChecksTask,
  skipRefresh,
  downloadJar,
} = checks

const {
  forcePushing,
  finalizing,
  fetchErrors,
  remoteCoverage,
  headResidue,
  pushResults,
  pushAttemptedOk,
  hasAnyRemote,
  staleRefs,
  remoteOnlyRefs,
  staleLocalBranches,
  remoteFullySynced,
  remoteStateText,
  remoteOnlyCommands,
  refreshPostCleanFacts,
  forcePush,
  forcePushBranches,
  openBackupLocation,
  pushStatusText,
} = useBfgCleanResult({
  manager: props.manager,
  i18n: props.i18n,
  project: projectRef,
  repoPath,
  resultData,
  actionError,
  log,
  showConfirm,
})

/**
 * 进入检查阶段（阶段切换留在组件里，检查判定逻辑在 composable）。
 * @param options.refresh 本次强制刷新远程（检查页的「刷新远程」按钮），忽略策略页勾选状态
 */
async function runChecks(options: { refresh?: boolean } = {}): Promise<void> {
  phase.value = "check"
  await runChecksTask(options)
}

/** 返回策略页：作废在飞的检查请求，避免回到表单后检查结果又写回来 */
function backToPlan(): void {
  checks.cancel()
  phase.value = "plan"
}

/** 组装清理计划并开始五步执行 */
function startClean() {
  // 重入保护：phase 是同步 ref，但按钮点击可能连发两次；第二次绝不能排进第二轮完整重写
  if (phase.value !== "check" || running.value || !allChecksOk.value) return
  const plan: BfgCleanPlan = {
    stripBiggerThanMb: stripMb.value,
    deleteFileGlobs: splitGlobList(deleteFiles.value),
    deleteFolderGlobs: splitGlobList(deleteFolders.value),
    // 敏感信息规则由扫描器生成（含明文），放在最前；手动规则追加在后
    replaceRules: [
      ...presetSecretRules.value,
      ...replaceText.value.split("\n").map((l) => l.trim()).filter(Boolean),
    ],
  }

  phase.value = "running"
  stepIndex.value = 0
  log.start("bfg")
  actionError.value = ""
  const controller = new AbortController()
  cleanController = controller

  void (async () => {
    try {
      const result = await props.manager.runBfgClean(repoPath.value, plan, {
        onStep: (step) => {
          const idx = steps.value.findIndex((s) => s.key === step)
          if (idx >= 0) stepIndex.value = idx
        },
        onOutput: (chunk) => log.append(chunk),
      }, controller.signal, { skipBackup: !autoBackup.value })
      resultData.value = result
      bfgCompleted.value = true
      log.finish("done")
      phase.value = "result"
      // 结果页附加事实（远端覆盖 / HEAD 保护复查）不阻塞主流程，失败也只是少一行提示
      void refreshPostCleanFacts(plan)
    } catch (e) {
      // 取消不是失败：文案单独给，避免用户以为仓库被写坏（取消发生在回写前则引用完全未动）
      const canceled = controller.signal.aborted
      const message = canceled ? props.i18n.bfgCleanCanceled : getErrorMessage(e)
      log.finish(message)
      actionError.value = message
      // 失败/取消都回检查阶段，让用户看到具体失败项后重试
      phase.value = "check"
    } finally {
      if (cleanController === controller) cleanController = null
    }
  })()
}

/**
 * 取消进行中的清理。
 * abort 会 kill bfg 进程并让后续 git 命令不再发起；回写事务是原子的，
 * 因此结果是「引用完全没动」或「已按事务改完」，不会出现半套引用。
 */
function cancelClean(): void {
  cleanController?.abort()
}

/** 底部提示文案（结果阶段显示耗时，错误阶段显示错误） */
const footerHint = computed(() => {
  if (actionError.value) return actionError.value
  if (phase.value === "result" && resultData.value) {
    const total = Object.values(resultData.value.durations).reduce((a, b) => a + b, 0)
    return `${props.i18n.bfgDuration}: ${(total / 1000).toFixed(1)}s`
  }
  // 底栏提示跟随备份勾选：取消后不能还写着「已自动创建全量备份」
  return autoBackup.value ? props.i18n.bfgHintBackup : props.i18n.bfgNoBackupWarn
})

/** 清理前后体积对比卡（共享 StatCardGrid；清理后变小则标绿以突出收益） */
const resultCards = computed<StatCardItem[]>(() => {
  const before = resultData.value?.sizeBefore ?? 0
  const after = resultData.value?.sizeAfter ?? 0
  const shrunk = after < before
  return [
    { key: "before", value: formatBytes(before, 1), label: props.i18n.bfgResultBefore },
    {
      key: "after",
      value: formatBytes(after, 1),
      label: props.i18n.bfgResultAfter,
      valueCls: shrunk ? "gp-statgrid-value--add" : undefined,
      // 缩减量直接可见，免去用户心算差值
      sub: shrunk ? `−${formatBytes(before - after, 1)}` : "",
    },
  ]
})

// Esc / 遮罩点击关闭统一走 useDialogClose（父层 v-if 控制挂载，挂载即可见；
// 清理执行中由 running 守卫忽略关闭；二次确认弹窗打开时同样不再响应，否则 Esc 会绕过确认
// 直接把向导关掉——ConfirmDialog 自己也监听 Esc，两层同时响应会一次关两个）
const dialogBusy = computed(() => running.value || genericConfirm.value.visible)
const { onMaskClick } = useDialogClose({
  onClose: () => emit("close", bfgCompleted.value),
  busy: dialogBusy,
})

/**
 * 「完成」：远端仍有未覆盖分支（或还没强推）时二次确认。
 * 不能只判「当前分支推没推」——那正是「提示已覆盖、重扫却还有远程引用」的来源。
 */
function onDoneClick(): void {
  if (!hasAnyRemote.value || remoteFullySynced.value) {
    emit("close", bfgCompleted.value)
    return
  }
  // 只有「当前分支已推、但仍有其它分支残留」才用「只强推了当前分支」这条文案；
  // 完全没推时用通用文案，避免答非所问。
  const message = pushAttemptedOk.value && staleRefs.value.length > 0
    ? fmtTemplate(props.i18n.bfgConfirmFinishStale, staleRefs.value.length)
    : props.i18n.bfgConfirmFinishMessage
  showConfirm(
    props.i18n.bfgConfirmFinishTitle,
    message,
    () => emit("close", bfgCompleted.value),
    props.i18n.bfgConfirmFinishAccept,
  )
}

// 卸载（关闭窗口/切换视图）时中止清理：否则 java 会继续写 %TEMP%、fetch 还在跑网络，
// Promise 也无人收尾。检查阶段的 abort 由 useBfgCleanChecks 自己的卸载钩子负责。
onBeforeUnmount(() => {
  cleanController?.abort()
})
</script>
