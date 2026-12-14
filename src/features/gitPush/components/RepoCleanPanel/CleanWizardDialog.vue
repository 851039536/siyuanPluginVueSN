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
                  >{{ fmt(i18n.bfgPresetDeleteHintMulti, presetGlobCount, presetPathsSample) }}</span>
                  <span
                    v-else
                    class="grcp-backup-path"
                  >{{ fmt(i18n.bfgPresetDeleteHint, presetFileName, presetPaths[0]) }}</span>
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
                  <span class="grcp-backup-path">{{ fmt(i18n.bfgPresetFolderHint, presetFolderGlobs.join("、")) }}</span>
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
                  <span>{{ fmt(i18n.bfgSecretRulesSummary, secretSummary.total, secretSummary.replaceCount, secretSummary.deleteCount) }}</span>
                </div>
                <div class="grcp-wizard-note">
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
                  <span>{{ fmt(i18n.bfgSecretWarnInHead, secretSummary.inHeadCount) }}</span>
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
                >{{ fmt(i18n.bfgRecommendHint, thresholdMb, scanResult.oversizedCount, formatBytes(scanResult.oversizedBytes, 1)) }}</p>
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
                :title="freshness.ahead.map(refLabel).join('\n')"
              >
                <Icon icon="mdi:alert-circle-outline" height="12" />
                <div class="grcp-remote-stale">
                  <span class="grcp-backup-path">{{ fmt(i18n.bfgCheckRemoteAheadDetail, freshness.ahead.map(refLabel).join("、")) }}</span>
                  <span class="grcp-backup-path">{{ i18n.bfgCheckRemoteAheadHint }}</span>
                </div>
              </div>
              <!-- 已分叉：上一轮清理尚未强推时属正常状态，只告警不阻断 -->
              <div
                v-if="freshness.diverged.length > 0"
                class="grcp-wizard-warning"
                :title="freshness.diverged.map(refLabel).join('\n')"
              >
                <Icon icon="mdi:alert-circle-outline" height="12" />
                <div class="grcp-remote-stale">
                  <span class="grcp-backup-path">{{ fmt(i18n.bfgCheckRemoteDivergedDetail, freshness.diverged.map(refLabel).join("、")) }}</span>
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
                <span class="grcp-backup-path">{{ fmt(i18n.bfgCheckRemoteFetchDetail, configuredFetchErrors.map((e) => `${e.remote}: ${e.error}`).join("；")) }}</span>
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
              <span>{{ fmt(i18n.bfgSecretResultHint, secretSummary.total) }}</span>
            </div>

            <!-- 远端仍与本地不一致：BFG 只重写本地分支，强推当前分支覆盖不到其余分支 -->
            <div
              v-if="hasAnyRemote && staleRefs.length > 0"
              class="grcp-wizard-warning"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <div class="grcp-remote-stale">
                <span>{{ fmt(i18n.bfgRemoteStaleList, staleRefs.length) }}</span>
                <span
                  class="grcp-backup-path"
                  :title="staleRefs.map(refLabel).join('\n')"
                >{{ staleRefs.map(refLabel).join("、") }}</span>
                <span
                  v-if="remoteOnlyRefs.length > 0"
                  class="grcp-remote-hint"
                >{{ fmt(i18n.bfgRemoteOnlyHint, remoteOnlyRefs.length, remoteOnlyCommands) }}</span>
                <Button
                  v-if="staleLocalBranches.length > 0"
                  variant="ghost"
                  size="xsmall"
                  dense
                  icon="cloudUpload"
                  :loading="forcePushing || finalizing"
                  :disabled="forcePushing || finalizing"
                  @click="forcePushBranches"
                >{{ fmt(i18n.bfgPushBranches, staleLocalBranches.length) }}</Button>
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
              <span>{{ fmt(i18n.bfgHeadResidueWarn, headResidue.count) }}</span>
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
              <span>{{ fmt(i18n.bfgOutputWarn, resultData.warnings.count) }}</span>
            </div>

            <!-- 收尾 fetch 失败：进入结果页而不是只闪一下页脚（否则重扫才发现远端还是旧的） -->
            <div
              v-if="fetchErrors.length > 0"
              class="grcp-wizard-warning grcp-wizard-warning--danger"
              :title="fetchErrors.map((e) => `${e.remote}: ${e.error}`).join('\n')"
            >
              <Icon icon="mdi:alert-circle-outline" height="12" />
              <span>{{ fmt(i18n.bfgFinalizeFetchFailed, fetchErrors.map((e) => e.remote).join(", ")) }}</span>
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
import type { GitProject, BfgCleanPlan, BfgCleanResult, BfgPreflight, BfgRemoteCoverage, BfgHeadResidue, BfgFetchError, RepoRemoteRef, RepoCleanWizardPreset, RepoScanResult } from "../../types"
import type { GitPushManager } from "../../GitPushManager"
import type { AllPlatformResult } from "../../managers/RemoteOps"
import type { StatCardItem } from "../common/StatCardGrid.vue"
import { Icon } from "@iconify/vue"
import { computed, onBeforeUnmount, ref } from "vue"
import { getErrorMessage } from "@/utils/stringUtils"
import { getNodeFsPathOs } from "@/utils/nodeModules"
import CloneLogPanel from "../common/CloneLogPanel.vue"
import Button from "@/components/Button.vue"
import Checkbox from "@/components/Checkbox.vue"
import ConfirmDialog from "@/components/ConfirmDialog.vue"
import Input from "@/components/Input.vue"
import Loader from "@/components/Loader.vue"
import Select from "@/components/Select.vue"
import StatCardGrid from "../common/StatCardGrid.vue"
import { formatBytes } from "@/utils/format"
import { PLATFORM_META } from "../../types"
import { useCloneLog } from "../../composables/useCloneLog"
import { useDialogClose } from "../../composables/useDialogClose"
import { useGenericConfirm } from "../../composables/useGenericConfirm"
import { fmtTemplate } from "../../utils/i18nFormat"
import { remoteFreshness, thresholdOptionsOf } from "../../utils/repoClean"
import { BFG_MIN_JAVA_MAJOR, cleanStepsOf } from "../../utils/repoClean"
import { resolveValidPath } from "../../utils/project"
import { openLocalPath, revealLocalPath } from "../../utils"

/** 清理阶段标识 */
type Phase = "plan" | "check" | "running" | "result"

const props = defineProps<{
  i18n: Record<string, any>
  manager: GitPushManager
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

/** 拆分逗号分隔 glob（去空 + 去重） */
function parseGlobs(s: string): string[] {
  return [...new Set(s.split(/[,，]/).map((g) => g.trim()).filter(Boolean))]
}

/** 是否配置了至少一项策略（含敏感信息扫描带入的规则：此时阈值可能为 0） */
const hasAnyStrategy = computed(() =>
  stripMb.value > 0 || parseGlobs(deleteFiles.value).length > 0
  || parseGlobs(deleteFolders.value).length > 0 || replaceText.value.trim().length > 0
  || presetSecretRules.value.length > 0,
)

// ── 前置检查状态（与 cleanRepo 执行前的判定同源：都走 manager.preflightBfg）──
const preflight = ref<BfgPreflight | null>(null)
const jarDownloading = ref(false)
const jarProgress = ref(0)
/** 检查阶段的 fetch/探测是否在跑：模板据此显示 loading，而不是先闪一排红叉 */
const checking = ref(false)
/**
 * 清理前的远端刷新是否可选：默认关（不联网）。
 * 开启后检查阶段先 fetch --prune 再判定；关闭时直接按本地已有的远程引用校验。
 */
const refreshBeforeCheck = ref(false)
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
/** 远端刷新状态（无配置远程时直接 ok：本次不联网；skipped = 用户没要求刷新） */
const remoteCheck = ref<{ state: "idle" | "loading" | "ok" | "skipped" | "failed", errors: BfgFetchError[] }>({
  state: "idle",
  errors: [],
})
/** 检查阶段读到的远端覆盖度（与结果页的 remoteCoverage 分开：两者取数时机不同） */
const checkCoverage = ref<BfgRemoteCoverage | null>(null)

/** 已配置的平台远程名（只对它们负责；仓库里可能还有 origin 等本应用不管的远程） */
const configuredRemoteNames = computed(() => new Set(
  [props.project.githubRemote, props.project.giteeRemote, props.project.giteaRemote, props.project.cnbRemote]
    .filter((name): name is string => !!name),
))
const hasConfiguredRemotes = computed(() => configuredRemoteNames.value.size > 0)

/** 只保留「本应用会强推的远程」的刷新失败：未配置远程的失败与本流程无关 */
const configuredFetchErrors = computed(() =>
  remoteCheck.value.errors.filter((e) => e.remote === "-" || configuredRemoteNames.value.has(e.remote)),
)

/** 清理前的远端新鲜度：ahead 阻断、diverged 告警（只关心会被强推的远程） */
const freshness = computed(() => remoteFreshness(checkCoverage.value, configuredRemoteNames.value))

/** Java 版本低于 BFG 要求（只在确认版本过低时为真；解析失败不拦） */
const javaTooOld = computed(() => {
  const pre = preflight.value
  return !!pre?.javaOk && pre.javaMajor > 0 && pre.javaMajor < BFG_MIN_JAVA_MAJOR
})

/** Java 检查行文案：版本过低时当场给出可操作提示，而不是等执行时才失败 */
function javaCheckLabel(pre: BfgPreflight | null): string {
  if (!pre?.javaOk) return String(props.i18n.bfgCheckJava)
  if (pre.javaMajor > 0 && pre.javaMajor < BFG_MIN_JAVA_MAJOR) {
    return fmt(String(props.i18n.bfgCheckJavaTooOld ?? ""), pre.javaVersion, BFG_MIN_JAVA_MAJOR)
  }
  return `${props.i18n.bfgCheckJava} (${pre.javaVersion})`
}

/** 检查项状态：loading 也阻断开始（检查没跑完就点「开始清理」等于绕过闸门） */
type CheckStatus = "ok" | "warn" | "fail" | "loading"
interface CheckItem {
  key: string
  status: CheckStatus
  label: string
  /** 悬停补充（长分支名 / 逐远程错误） */
  title?: string
}

/** 检查项状态 → 图标（loading 用云同步图标，避免转圈依赖动画） */
function checkIcon(status: CheckStatus): string {
  if (status === "ok") return "mdi:check-circle-outline"
  if (status === "fail") return "mdi:close-circle-outline"
  if (status === "warn") return "mdi:alert-circle-outline"
  return "mdi:cloud-sync-outline"
}

/**
 * 远端新鲜度检查项：ahead 是唯一会阻断「开始清理」的状态。
 * 刷新是可选前置：没刷新时只给「按本地已有引用校验」的告警，不阻断；
 * 刷新失败/覆盖度读不到同样只告警——离线时清理本身仍可执行，强推还有 --force-with-lease 兜底。
 */
const remoteCheckItem = computed<CheckItem>(() => {
  if (!hasConfiguredRemotes.value) {
    return { key: "remote", status: "ok", label: props.i18n.bfgCheckRemoteNoRemote }
  }
  if (checking.value || remoteCheck.value.state === "loading") {
    return { key: "remote", status: "loading", label: props.i18n.bfgCheckRemoteLoading }
  }
  const { ahead, diverged } = freshness.value
  if (ahead.length > 0) {
    return {
      key: "remote",
      status: "fail",
      label: fmt(props.i18n.bfgCheckRemoteAhead, ahead.length),
      title: ahead.map(refLabel).join("\n"),
    }
  }
  // 用户没要求刷新（默认）：结论基于本地已有的远程引用，只提示不阻断
  if (remoteCheck.value.state === "skipped") {
    return {
      key: "remote",
      status: "warn",
      label: props.i18n.bfgCheckRemoteSkipped,
      title: props.i18n.bfgRefreshBeforeCheckTip,
    }
  }
  if (configuredFetchErrors.value.length > 0) {
    return { key: "remote", status: "warn", label: props.i18n.bfgCheckRemoteFetchFailed }
  }
  if (!checkCoverage.value) {
    return { key: "remote", status: "warn", label: props.i18n.bfgCheckRemoteUnavailable }
  }
  if (diverged.length > 0) {
    return {
      key: "remote",
      status: "warn",
      label: fmt(props.i18n.bfgCheckRemoteDiverged, diverged.length),
      title: diverged.map(refLabel).join("\n"),
    }
  }
  return { key: "remote", status: "ok", label: props.i18n.bfgCheckRemoteOk }
})

/** 检查清单条目（key 对齐 i18n 键 bfgCheckWorkspace 等） */
const checkItems = computed<CheckItem[]>(() => {
  const pre = preflight.value
  if (!pre) return []
  return [
    { key: "workspace", status: pre.dirty ? "fail" : "ok", label: props.i18n.bfgCheckWorkspace },
    { key: "rebase", status: pre.rebaseStuck ? "fail" : "ok", label: props.i18n.bfgCheckRebase },
    { key: "detached", status: pre.detached ? "fail" : "ok", label: props.i18n.bfgCheckDetached },
    { key: "shallow", status: pre.shallow ? "fail" : "ok", label: props.i18n.bfgCheckShallow },
    remoteCheckItem.value,
    { key: "java", status: pre.javaOk && !javaTooOld.value ? "ok" : "fail", label: javaCheckLabel(pre) },
    { key: "jar", status: pre.jarOk ? "ok" : "fail", label: props.i18n.bfgCheckJar },
  ]
})

/** 检查项是否全部通过：warn 放行（远端无法确认/已分叉），fail 与 loading 阻断 */
const allChecksOk = computed(() =>
  !checking.value
  && !!preflight.value
  && checkItems.value.every((c) => c.status === "ok" || c.status === "warn"))

// ── 执行状态 ──
const log = useCloneLog()
const stepIndex = ref(0)
/** 清理结果 */
const resultData = ref<BfgCleanResult | null>(null)
/** 强推状态 */
const forcePushing = ref(false)
/** 收尾状态（强推后自动 fetch --prune + gc） */
const finalizing = ref(false)
/** 强推/下载错误提示 */
const actionError = ref("")
/** 本轮是否真的完成过本地重写（决定关闭后父面板是否重扫、以及关闭语义） */
const bfgCompleted = ref(false)
/**
 * 当前分支是否已在全部已配置远程强推成功。
 * 注意它只代表「当前分支」，不代表远端所有分支都干净——后者由 remoteCoverage 判定。
 */
const pushAttemptedOk = ref(false)
/** 收尾阶段 fetch 失败（进入结果页，而不是只闪一下页脚文案） */
const fetchErrors = ref<BfgFetchError[]>([])
/** 远端覆盖情况（clean 完成时先取一次，强推/收尾后重新取） */
const remoteCoverage = ref<BfgRemoteCoverage | null>(null)
/** 正在执行的清理控制器：取消按钮与组件卸载时 abort（kill bfg / 后续 git 不再发起） */
let cleanController: AbortController | null = null
/** 项目是否配置了任何远程（纯本地仓库不该出现「未推送」的警告与二次确认） */
const hasAnyRemote = computed(() =>
  !!(props.project.githubRemote || props.project.giteeRemote || props.project.giteaRemote || props.project.cnbRemote),
)
/** 逐平台强推结果行（当前分支强推与其余分支强推共用同一形状） */
interface BfgPushRow {
  key: string
  label: string
  ok: boolean
  skipped: boolean
  canceled: boolean
  /** --force-with-lease 拒绝：远端在清理期间又出现了本地未包含的提交 */
  leaseRejected: boolean
  reason: string
}

/** 强推逐平台结果（替换原先「结果见上方提示」的空白指向） */
const pushResults = ref<BfgPushRow[]>([])
/** 目标文件是否仍在 HEAD（BFG 默认保护最新提交） */
const headResidue = ref<BfgHeadResidue | null>(null)

/** 仍与本地不一致的远端分支（diverged / remote-only；只看已配置远程） */
const staleRefs = computed(() =>
  (remoteCoverage.value?.stale ?? []).filter((ref) => configuredRemoteNames.value.has(ref.remote)),
)
/** 仅远端存在的分支：BFG 无法重写，只能删除或 fetch 成本地分支后重清 */
const remoteOnlyRefs = computed(() => staleRefs.value.filter((ref) => ref.state === "remote-only"))
/** 本地有同名分支、但远端仍是旧历史的分支名（去重；排除当前分支——它由「强推远端」负责） */
const staleLocalBranches = computed(() => {
  const names = new Set<string>()
  const current = remoteCoverage.value?.currentBranch ?? ""
  for (const ref of staleRefs.value) {
    if (ref.state === "diverged" && ref.branch !== current) names.add(ref.branch)
  }
  return [...names]
})
/**
 * 远端是否真的干净：没有任何 stale 引用 + 收尾 fetch 全部成功。
 * 以 refs 实测为准，而不是「本轮点没点过强推」——没有历史变化时远端本来就已经同步。
 */
const remoteFullySynced = computed(() =>
  hasAnyRemote.value
  && !!remoteCoverage.value
  && staleRefs.value.length === 0
  && fetchErrors.value.length === 0,
)

/** 远端状态文案（未配置 / 收尾失败 / 已同步 / 当前分支已推但有残留 / 未推送） */
const remoteStateText = computed(() => {
  if (!hasAnyRemote.value) return props.i18n.bfgRemoteStateNoRemote
  if (remoteFullySynced.value) return props.i18n.bfgRemoteSynced
  // 没有残留分支、但收尾 fetch 失败：无法确认远端状态，不能说「同步」也不能说「未推送」
  if (staleRefs.value.length === 0) return props.i18n.bfgRemoteFetchFailed
  if (pushAttemptedOk.value) return fmt(props.i18n.bfgRemotePartial, staleRefs.value.length)
  return props.i18n.bfgRemoteStatePending
})

/** 远端引用展示名（`github/1.0.0.0`） */
function refLabel(ref: RepoRemoteRef): string {
  return `${ref.remote}/${ref.branch}`
}

/** 仅远端分支的处理命令（复制到终端；最多列 3 条，避免长列表挤爆弹窗） */
const remoteOnlyCommands = computed(() =>
  remoteOnlyRefs.value
    .slice(0, 3)
    .map((ref) => `git push ${ref.remote} --delete ${ref.branch}`)
    .join("；"),
)

/** 通用确认弹窗（未强推就点「完成」时二次确认） */
const { genericConfirm, showConfirm, doGenericConfirm, cancelGenericConfirm } = useGenericConfirm()

/** i18n 模板填充（{0}/{1} 占位） */
function fmt(template: string, ...args: (string | number)[]): string {
  return fmtTemplate(template, ...args)
}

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

// Esc / 遮罩点击关闭统一走 useDialogClose（父层 v-if 控制挂载，挂载即可见；
// 清理执行中由 running 守卫忽略关闭；二次确认弹窗打开时同样不再响应，否则 Esc 会绕过确认
// 直接把向导关掉——ConfirmDialog 自己也监听 Esc，两层同时响应会一次关两个）
const dialogBusy = computed(() => running.value || genericConfirm.value.visible)
const { onMaskClick } = useDialogClose({
  onClose: () => emit("close", bfgCompleted.value),
  busy: dialogBusy,
})

/** 检查阶段在飞请求的取消句柄与代号：重进检查/关闭弹窗时作废旧结果 */
let checkController: AbortController | null = null
let checkToken = 0

/**
 * 进入检查阶段：可选地先刷新远端（勾了「清理前刷新远程」或点检查页「刷新远程」时才联网），
 * 再读取远端覆盖度与本地前置检查。
 *
 * 刷新是可选项而不是前置条件：默认不联网，直接按本地已有的远程引用判定，网络差/离线时
 * 也能立刻开始清理。需要联网复核时由用户在策略页勾选，或在检查页点「刷新远程」。
 *
 * 刷新后必须立刻按覆盖度判定：强推固定用 `--force-with-lease`，刷新会让它的期望值等于远端
 * 当前值；本地若落后，清理后的强推就会覆盖远端独有提交。不刷新时 lease 仍以旧引用为期望值，
 * 远端有新提交推送会被拒绝（不会被覆盖），代价只是「本地落后」只能按上次 fetch 的引用判断。
 * 刷新失败不阻断：远端状态未知时以 lease 兜底，而清理本身仍是纯本地操作。
 *
 * @param options.refresh 本次强制刷新（检查页的「刷新远程」按钮），忽略策略页勾选状态
 */
async function runChecks(options: { refresh?: boolean } = {}) {
  const my = ++checkToken
  checkController?.abort()
  const controller = new AbortController()
  checkController = controller
  phase.value = "check"
  checking.value = true
  preflight.value = null
  checkCoverage.value = null
  actionError.value = ""
  const willRefresh = hasConfiguredRemotes.value && (!!options.refresh || refreshBeforeCheck.value)
  remoteCheck.value = {
    state: !hasConfiguredRemotes.value ? "ok" : willRefresh ? "loading" : "skipped",
    errors: [],
  }

  try {
    if (willRefresh) {
      let errors: BfgFetchError[] = []
      try {
        const res = await props.manager.refreshRemoteTrackingRefs(repoPath.value, controller.signal)
        errors = res.fetchErrors
      } catch (e) {
        // 取消优先：关闭弹窗/重进检查时不能再把结果写回旧界面
        if (controller.signal.aborted || my !== checkToken) return
        // 致命失败（路径不可用等）按「该项目刷新失败」处理，而不是让检查页整个打不开
        errors = [{ remote: "-", error: getErrorMessage(e) || String(e) }]
      }
      if (my !== checkToken) return
      remoteCheck.value = { state: errors.length > 0 ? "failed" : "ok", errors }
    }

    // 覆盖度与本地前置检查互不依赖：并行取；覆盖度失败只少一行远端结论，不影响其它检查项
    const [coverage, pre] = await Promise.all([
      hasConfiguredRemotes.value
        ? props.manager.getBfgRemoteCoverage(repoPath.value).catch(() => null)
        : Promise.resolve(null),
      props.manager.preflightBfg(repoPath.value).catch((e: unknown) => {
        if (my === checkToken) actionError.value = getErrorMessage(e) || String(e)
        return null
      }),
    ])
    if (my !== checkToken) return
    checkCoverage.value = coverage
    if (pre) preflight.value = pre
  } finally {
    if (my === checkToken) checking.value = false
  }
}

/**
 * 跳过在飞的远程刷新：关掉本次刷新，并按本地已有引用重跑检查。
 * 刷新只是可选前置，网络卡住时不该逼用户等一个必然失败的 fetch 超时。
 */
function skipRefresh() {
  refreshBeforeCheck.value = false
  void runChecks()
}

/** 返回策略页：作废在飞的检查请求，避免回到表单后检查结果又写回来 */
function backToPlan() {
  checkToken++
  checkController?.abort()
  checkController = null
  checking.value = false
  phase.value = "plan"
}

/** 下载 bfg.jar（进度回显） */
async function downloadJar() {
  jarDownloading.value = true
  jarProgress.value = 0
  try {
    await props.manager.downloadBfgJar((pct) => { jarProgress.value = pct })
    preflight.value = await props.manager.preflightBfg(repoPath.value)
  } catch (e) {
    actionError.value = getErrorMessage(e)
  } finally {
    jarDownloading.value = false
  }
}

/** 组装清理计划并开始五步执行 */
function startClean() {
  // 重入保护：phase 是同步 ref，但按钮点击可能连发两次；第二次绝不能排进第二轮完整重写
  if (phase.value !== "check" || running.value || !allChecksOk.value) return
  const plan: BfgCleanPlan = {
    stripBiggerThanMb: stripMb.value,
    deleteFileGlobs: parseGlobs(deleteFiles.value),
    deleteFolderGlobs: parseGlobs(deleteFolders.value),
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

/**
 * 结果页附加事实：远端覆盖 + HEAD 保护复查。
 * 失败只降级（对应提示不显示），不影响清理结果本身。
 */
async function refreshPostCleanFacts(plan: BfgCleanPlan): Promise<void> {
  try {
    const [coverage, residue] = await Promise.all([
      props.manager.getBfgRemoteCoverage(repoPath.value),
      props.manager.getBfgHeadResidue(repoPath.value, plan),
    ])
    remoteCoverage.value = coverage
    headResidue.value = residue
  } catch {
    /* 附加事实取不到就少两行提示，不打断结果页 */
  }
}

/** 只重取远端覆盖（强推/收尾后调用）；失败保留上一次结果，绝不把「查不到」当成「已同步」 */
async function refreshCoverage(): Promise<void> {
  const coverage = await props.manager.getBfgRemoteCoverage(repoPath.value).catch(() => null)
  if (coverage) remoteCoverage.value = coverage
}

/**
 * `--force-with-lease` 拒绝的特征：远端在清理期间又出现了新提交（远端跟踪引用与远端实际值不符）。
 * 刻意不收 `[rejected]` / `non-fast-forward`：分支保护等拒绝也带这些字样，误判会把真正原因
 * 掩盖成「远端有新提交」。
 */
const LEASE_REJECT_RE = /stale info|fetch first|cannot lock ref/i

/**
 * 从 stderr 里挑第一条可读原因。
 * git push 的首行常是 `To <url>`，直接取首行会把「为什么失败」显示成远端地址。
 */
function firstErrorLine(stderr: string): string {
  const lines = stderr.split("\n").map((line) => line.trim()).filter(Boolean)
  const hit = lines.find((line) => /error|fatal|rejected|denied|failed/i.test(line))
  return (hit ?? lines[0] ?? "").slice(0, 120)
}

/** 把 AllPlatformResult 投影成逐平台行（当前分支与其余分支强推共用） */
function toPushRows(res: AllPlatformResult): BfgPushRow[] {
  return PLATFORM_META
    .map((pm) => ({ pm, result: res[pm.key] }))
    .filter((row) => !!row.result)
    .map(({ pm, result }) => ({
      key: pm.key,
      label: pm.label,
      ok: result.ok,
      skipped: !!result.skipped,
      canceled: !!result.canceled,
      leaseRejected: !result.ok && LEASE_REJECT_RE.test(result.stderr || ""),
      reason: firstErrorLine(result.stderr || ""),
    }))
}

/** 应用一次强推结果：逐平台行 + 当前分支是否已成功 + 提示文案 */
function applyPushResult(res: AllPlatformResult, updateCurrentBranch = true): { message: string, leaseRejected: boolean } {
  const rows = toPushRows(res)
  pushResults.value = rows
  const attempted = rows.filter((row) => !row.skipped)
  // 只代表「当前分支在全部已配置远程推送成功」；远端其它分支是否干净由 remoteCoverage 判定。
  // 强推其余分支的批次不改写它：那些结果与「当前分支推没推」无关。
  if (updateCurrentBranch) {
    pushAttemptedOk.value = attempted.length > 0 && attempted.every((row) => row.ok)
  }
  const failed = rows.filter((row) => !row.ok && !row.skipped)
  return {
    message: failed.length > 0
      ? `${props.i18n.bfgForcePushDone}（${failed.length} ${props.i18n.bfgForcePushFailedCount}）`
      : props.i18n.bfgForcePushDone,
    leaseRejected: rows.some((row) => row.leaseRejected),
  }
}

/** 强推当前分支（复用现有 forcePushToAll；成功后自动收尾 fetch --prune + gc 清除本地残留） */
async function forcePush() {
  if (forcePushing.value || finalizing.value) return
  forcePushing.value = true
  actionError.value = ""
  try {
    const res = await props.manager.forcePushToAll(props.project.id)
    const { message, leaseRejected } = applyPushResult(res)
    // lease 拒绝是「远端未被覆盖」的正面结果，必须讲清楚，否则用户以为清理失败
    await runFinalize(leaseRejected ? `${message}；${props.i18n.bfgForcePushLeaseRejected}` : message)
  } catch (e) {
    actionError.value = getErrorMessage(e)
  } finally {
    forcePushing.value = false
  }
}

/** 强推其余被 BFG 重写的本地分支（二次确认，避免误覆盖远端其它分支） */
function forcePushBranches(): void {
  const branches = staleLocalBranches.value
  if (branches.length === 0 || forcePushing.value || finalizing.value) return
  showConfirm(
    props.i18n.bfgPushBranchesTitle,
    fmt(
      props.i18n.bfgPushBranchesConfirm,
      branches.length,
      branches.slice(0, 8).join("、"),
    ),
    () => { void doForcePushBranches() },
    props.i18n.bfgPushBranches,
  )
}

async function doForcePushBranches(): Promise<void> {
  forcePushing.value = true
  actionError.value = ""
  try {
    const res = await props.manager.forcePushBranchesToAll(props.project.id, staleLocalBranches.value)
    const { message, leaseRejected } = applyPushResult(res, false)
    await runFinalize(`${leaseRejected ? `${props.i18n.bfgForcePushLeaseRejected}；` : ""}${message}；${props.i18n.bfgPushBranchesDone}`)
  } catch (e) {
    actionError.value = getErrorMessage(e)
  } finally {
    forcePushing.value = false
  }
}

/** 收尾：fetch --prune 全部远程 + reflog 过期 + gc（同步远程跟踪引用并物理清除本地残留） */
async function runFinalize(prefixMsg?: string) {
  finalizing.value = true
  try {
    log.append(`\n${props.i18n.bfgFinalizing}\n`)
    const result = await props.manager.finalizeBfgClean(repoPath.value, (chunk) => log.append(chunk))
    fetchErrors.value = result.fetchErrors
    // 收尾后再取覆盖度与体积：此前 refs/remotes 仍指旧历史，结论会失真
    await refreshCoverage()
    const freshSize = await props.manager.measureRepoSize(repoPath.value).catch(() => null)
    if (freshSize !== null && resultData.value) {
      resultData.value = { ...resultData.value, sizeAfter: freshSize }
    }
    const suffix = result.fetchErrors.length > 0
      ? fmt(props.i18n.bfgFinalizeFetchFailed, result.fetchErrors.map((e) => e.remote).join(", "))
      : props.i18n.bfgFinalizeDone
    actionError.value = prefixMsg ? `${prefixMsg}；${suffix}` : suffix
  } catch (e) {
    actionError.value = getErrorMessage(e)
  } finally {
    finalizing.value = false
  }
}

/** 逐平台状态文案 */
function pushStatusText(row: BfgPushRow): string {
  if (row.skipped) return props.i18n.bfgPushPlatformSkipped
  if (row.ok) return props.i18n.bfgPushPlatformOk
  if (row.canceled) return fmtTemplate(props.i18n.bfgPushPlatformFailed, props.i18n.canceled)
  return fmtTemplate(props.i18n.bfgPushPlatformFailed, row.reason || "—")
}

/** 打开备份所在文件夹（bundle 在应用数据目录，不在 .git 内；优先选中文件，无 shell 能力时退化为打开目录） */
function openBackupLocation(): void {
  const backupPath = resultData.value?.backupPath
  if (!backupPath) return
  if (revealLocalPath(backupPath)) return
  const dir = getNodeFsPathOs()?.path.dirname(backupPath) ?? ""
  if (dir) void openLocalPath(dir)
}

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
    ? fmt(props.i18n.bfgConfirmFinishStale, staleRefs.value.length)
    : props.i18n.bfgConfirmFinishMessage
  showConfirm(
    props.i18n.bfgConfirmFinishTitle,
    message,
    () => emit("close", bfgCompleted.value),
    props.i18n.bfgConfirmFinishAccept,
  )
}

// 卸载（关闭窗口/切换视图）时中止清理与检查：否则 java 会继续写 %TEMP%、fetch 还在跑网络，
// Promise 也无人收尾
onBeforeUnmount(() => {
  checkController?.abort()
  cleanController?.abort()
})
</script>
