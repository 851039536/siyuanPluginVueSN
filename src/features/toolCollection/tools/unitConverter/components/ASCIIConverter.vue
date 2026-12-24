<template>
  <div class="ascii-converter">
    <div class="converter-section">
      <h4>TEXT → ASCII</h4>
      <Input
        v-model="textInput"
        type="textarea"
        size="xsmall"
        label="INPUT"
        placeholder="请输入要转换的文本"
        :rows="3"
        @change="commitText"
      />
      <div
        v-if="asciiResult"
        class="output-group"
      >
        <label>OUTPUT</label>
        <div class="ascii-output">
          {{ asciiResult }}
        </div>
      </div>
    </div>

    <div class="converter-section">
      <h4>ASCII → TEXT</h4>
      <Input
        v-model="asciiInput"
        type="textarea"
        size="xsmall"
        label="INPUT"
        placeholder="请输入ASCII码，用空格或逗号分隔"
        :rows="3"
        @change="commitAscii"
      />
      <div
        v-if="textResult"
        class="output-group"
      >
        <label>OUTPUT</label>
        <div class="text-output">
          {{ textResult }}
        </div>
      </div>
    </div>

    <div class="converter-section">
      <h4>CHAR TABLE</h4>
      <div class="ascii-table-controls">
        <label>RANGE</label>
        <div class="range-controls">
          <Input
            v-model.number="tableStart"
            type="number"
            size="xsmall"
          />
          <span>—</span>
          <Input
            v-model.number="tableEnd"
            type="number"
            size="xsmall"
          />
        </div>
      </div>
      <div class="ascii-table">
        <div class="table-header">
          <span>DEC</span>
          <span>HEX</span>
          <span>BIN</span>
          <span>CHAR</span>
        </div>
        <div class="table-body">
          <div
            v-for="row in asciiTableData"
            :key="row.dec"
            class="table-row"
          >
            <span>{{ row.dec }}</span>
            <span>{{ row.hex }}</span>
            <span>{{ row.bin }}</span>
            <span>{{ row.char }}</span>
          </div>
        </div>
      </div>
    </div>

    <div class="converter-info">
      <h4>NOTES</h4>
      <ul>
        <li>文本转ASCII：输入任意文本，转换为对应的ASCII码值</li>
        <li>ASCII转文本：输入ASCII码（十进制），用空格或逗号分隔</li>
        <li>ASCII码表：显示指定范围的ASCII字符对照表</li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
// ASCII 码转换器组件：文本↔ASCII 互转 + 可调范围 ASCII 对照表
import {
  computed,
  ref,
} from "vue"
import Input from "@/components/Input.vue"

const emit = defineEmits<{
  /** 用户显式提交换算后上报（不逐键上报）；count 为本次转换得到的字符/编码个数 */
  commit: [payload: { ok: boolean, count: number }]
}>()

const ASCII_MAX = 127
const textInput = ref("")
const asciiInput = ref("")
const tableStart = ref(32)
const tableEnd = ref(126)

// 控制字符名称映射（常量）
const CONTROL_CHARS = [
  "NUL",
  "SOH",
  "STX",
  "ETX",
  "EOT",
  "ENQ",
  "ACK",
  "BEL",
  "BS",
  "HT",
  "LF",
  "VT",
  "FF",
  "CR",
  "SO",
  "SI",
  "DLE",
  "DC1",
  "DC2",
  "DC3",
  "DC4",
  "NAK",
  "SYN",
  "ETB",
  "CAN",
  "EM",
  "SUB",
  "ESC",
  "FS",
  "GS",
  "RS",
  "US",
]

// 文本转ASCII
const asciiResult = computed(() => {
  if (!textInput.value) return ""
  return Array.from(textInput.value)
    .map((char) => char.charCodeAt(0))
    .join(" ")
})

// ASCII转文本
const textResult = computed(() => {
  if (!asciiInput.value) return ""

  try {
    const codes = asciiInput.value
      .split(/[\s,]+/)
      .filter((code) => code.trim())
      .map((code) => Number.parseInt(code.trim()))
      .filter((code) => !isNaN(code) && code >= 0 && code <= ASCII_MAX)

    return String.fromCharCode(...codes)
  } catch {
    return "无效的ASCII码"
  }
})

// ASCII码表数据
const asciiTableData = computed(() => {
  const start = Math.max(0, Math.min(ASCII_MAX, tableStart.value))
  const end = Math.max(start, Math.min(ASCII_MAX, tableEnd.value))

  return Array.from({ length: end - start + 1 }, (_, i) => {
    const code = start + i
    return {
      dec: code,
      hex: code.toString(16).toUpperCase(),
      bin: code.toString(2).padStart(8, "0"),
      char: getCharForDisplay(code),
    }
  })
})

function getCharForDisplay(code: number): string {
  if (code < 32) return CONTROL_CHARS[code] || ""
  if (code === ASCII_MAX) return "DEL"
  return String.fromCharCode(code)
}

/** 文本 → ASCII：提交后有编码输出才算成功，count 为字符数 */
function commitText() {
  const ok = asciiResult.value !== ""
  emit("commit", {
    ok,
    count: ok ? Array.from(textInput.value).length : 0,
  })
}

/** ASCII → 文本：提交后有文本输出才算成功，count 为有效编码个数 */
function commitAscii() {
  const ok = textResult.value !== ""
  const validCount = asciiInput.value
    .split(/[\s,]+/)
    .filter((code) => {
      const n = Number.parseInt(code.trim(), 10)
      return !Number.isNaN(n) && n >= 0 && n <= ASCII_MAX
    })
    .length
  emit("commit", {
    ok,
    count: ok ? validCount : 0,
  })
}
</script>

<style lang="scss" scoped>
@use "../styles/ASCIIConverter.scss";
@use "../styles/index.scss";
</style>
