<template>
  <div class="daily-explanation">
    <div class="header">
      <h2>📊 Daily Market Explanation</h2>
      <div class="controls">
        <select v-model="selectedDays" @change="loadExplanations">
          <option :value="1">Last Day</option>
          <option :value="3">Last 3 Days</option>
          <option :value="5">Last 5 Days</option>
          <option :value="10">Last 10 Days</option>
        </select>
        <button @click="loadExplanations" class="refresh-btn">🔄 Refresh</button>
      </div>
    </div>

    <div v-if="loading" class="loading">Loading explanations...</div>
    <div v-else-if="error" class="error">{{ error }}</div>

    <div v-else class="explanations-list">
      <div v-for="exp in explanations" :key="exp.day" class="explanation-card">
        <!-- Header -->
        <div class="card-header" :class="exp.movement.direction.toLowerCase()">
          <div class="date-title">
            <h3>{{ formatDate(exp.day) }}</h3>
            <span class="day-type">{{ exp.session.sessionType.replace(/_/g, ' ') }}</span>
          </div>
          <div class="movement-badge" :class="exp.movement.direction.toLowerCase()">
            <span class="change-pts">{{ exp.movement.changePts > 0 ? '+' : '' }}{{ exp.movement.changePts }}</span>
            <span class="change-pct">{{ exp.movement.changePct > 0 ? '+' : '' }}{{ exp.movement.changePct.toFixed(2) }}%</span>
            <span class="direction-icon">{{ exp.movement.direction === 'UP' ? '📈' : exp.movement.direction === 'DOWN' ? '📉' : '➡️' }}</span>
          </div>
        </div>

        <!-- Primary Reason -->
        <div class="primary-reason">
          <div class="confidence-badge" :class="exp.movement.confidenceLevel.toLowerCase()">
            {{ exp.movement.confidenceLevel }} CONFIDENCE
          </div>
          <p class="reason-text">{{ exp.movement.primaryReason }}</p>
        </div>

        <!-- Contributing Factors -->
        <div v-if="exp.movement.contributingFactors.length" class="section">
          <h4>🎯 Key Drivers</h4>
          <ul class="factors-list">
            <li v-for="(factor, idx) in exp.movement.contributingFactors" :key="idx">
              {{ factor }}
            </li>
          </ul>
        </div>

        <!-- Levels Analysis Summary -->
        <div class="section levels-summary">
          <h4>🎚️ Levels Analysis</h4>
          <p class="summary-text">{{ exp.levelsAnalysis.summary }}</p>
        </div>

        <!-- Support Levels Detail -->
        <div v-if="exp.levelsAnalysis.support.length" class="section support-section">
          <h4>🛡️ Support Levels</h4>
          <div v-for="level in exp.levelsAnalysis.support" :key="level.level" class="level-detail">
            <div class="level-header">
              <span class="level-type">{{ level.type }}</span>
              <span class="level-price">{{ level.level }}</span>
              <span class="level-status" :class="level.held ? 'held' : 'broken'">
                {{ level.held ? 'HELD' : `BROKE ${level.brokeAt}` }}
              </span>
              <span class="tests-count">
                {{ level.timesTested }}x tested · first {{ level.firstTestAt }}
              </span>
            </div>
            <p class="level-reason">{{ level.reason }}</p>
            <div class="validation-points">
              <span v-for="(point, idx) in level.validationPoints" :key="idx" class="validation-point">
                • {{ point }}
              </span>
            </div>
          </div>
        </div>

        <!-- Resistance Levels Detail -->
        <div v-if="exp.levelsAnalysis.resistance.length" class="section resistance-section">
          <h4>🚧 Resistance Levels</h4>
          <div v-for="level in exp.levelsAnalysis.resistance" :key="level.level" class="level-detail">
            <div class="level-header">
              <span class="level-type">{{ level.type }}</span>
              <span class="level-price">{{ level.level }}</span>
              <span class="level-status" :class="level.held ? 'held' : 'broken'">
                {{ level.held ? 'HELD' : `BROKE ${level.brokeAt}` }}
              </span>
              <span class="tests-count">
                {{ level.timesTested }}x tested · first {{ level.firstTestAt }}
              </span>
            </div>
            <p class="level-reason">{{ level.reason }}</p>
            <div class="validation-points">
              <span v-for="(point, idx) in level.validationPoints" :key="idx" class="validation-point">
                • {{ point }}
              </span>
            </div>
          </div>
        </div>

        <!-- Opening Gap -->
        <div v-if="exp.session.openingGapReason" class="section">
          <h4>🌅 Opening</h4>
          <p>{{ exp.session.openingGapReason }}</p>
        </div>

        <!-- Key Time Events -->
        <div v-if="exp.session.keyTimeEvents.length" class="section">
          <h4>⏰ Key Time Events</h4>
          <div v-for="event in exp.session.keyTimeEvents" :key="event.time" class="time-event">
            <span class="event-time">{{ event.time }}</span>
            <span class="event-name">{{ event.event }}</span>
            <span class="event-price">@ {{ Math.round(event.price) }}</span>
            <p class="event-impact">{{ event.impact }}</p>
          </div>
        </div>

        <!-- Technical Drivers -->
        <div v-if="exp.drivers.technical.length" class="section">
          <h4>📐 Technical Signals</h4>
          <div v-for="tech in exp.drivers.technical" :key="tech.factor" class="technical-driver">
            <div class="tech-header">
              <span class="tech-factor">{{ tech.factor }}</span>
              <span class="tech-impact" :class="tech.impact.toLowerCase()">
                {{ tech.impact }}
              </span>
              <span class="tech-strength">{{ tech.strength }}/100</span>
            </div>
            <p class="tech-desc">{{ tech.description }}</p>
          </div>
        </div>

        <!-- Volatility -->
        <div v-if="exp.drivers.volatility" class="section">
          <h4>📊 Volatility (VIX)</h4>
          <div class="volatility-box" :class="exp.drivers.volatility.impact.toLowerCase()">
            <p>{{ exp.drivers.volatility.interpretation }}</p>
            <span class="vix-change">{{ exp.drivers.volatility.vixChange > 0 ? '+' : '' }}{{ exp.drivers.volatility.vixChange }}%</span>
          </div>
        </div>

        <!-- Flows -->
        <div v-if="exp.drivers.flows" class="section">
          <h4>💰 Flows</h4>
          <p>{{ exp.drivers.flows.interpretation }}</p>
          <div v-if="exp.drivers.flows.fiiNet !== null || exp.drivers.flows.diiNet !== null" class="flows-detail">
            <span v-if="exp.drivers.flows.fiiNet !== null">
              FII: {{ exp.drivers.flows.fiiNet > 0 ? '+' : '' }}₹{{ Math.round(exp.drivers.flows.fiiNet) }}cr
            </span>
            <span v-if="exp.drivers.flows.diiNet !== null">
              DII: {{ exp.drivers.flows.diiNet > 0 ? '+' : '' }}₹{{ Math.round(exp.drivers.flows.diiNet) }}cr
            </span>
          </div>
        </div>

        <!-- News -->
        <div v-if="exp.drivers.news.length" class="section">
          <h4>📰 News Impact</h4>
          <div v-for="item in exp.drivers.news.slice(0, 5)" :key="item.headline" class="news-item">
            <div class="news-header">
              <span class="news-impact" :class="item.impact.toLowerCase()">
                {{ item.impact === 'POSITIVE' ? '🟢' : item.impact === 'NEGATIVE' ? '🔴' : '⚪' }}
              </span>
              <span class="news-relevance">{{ item.relevance }}</span>
              <span class="news-time">{{ item.timing }}</span>
            </div>
            <p class="news-headline">{{ item.headline.slice(0, 150) }}{{ item.headline.length > 150 ? '...' : '' }}</p>
            <p class="news-effect">{{ item.effect }}</p>
          </div>
        </div>

        <!-- Trading Implications -->
        <div class="section trading-implications">
          <h4>💡 Trading Implications</h4>
          <ul class="implications-list">
            <li v-for="(implication, idx) in exp.tradingImplications" :key="idx">
              {{ implication }}
            </li>
          </ul>
        </div>

        <!-- Full Explanation (Collapsible) -->
        <div class="section full-explanation">
          <button @click="toggleFullExplanation(exp.day)" class="toggle-btn">
            {{ showFullExplanation[exp.day] ? '▼' : '▶' }} Full Detailed Explanation
          </button>
          <div v-show="showFullExplanation[exp.day]" class="full-text">
            <pre>{{ exp.fullExplanation }}</pre>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import type { DailyExplanation } from '../../services/compute/dailyExplanation'

const selectedDays = ref(5)
const explanations = ref<DailyExplanation[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const showFullExplanation = ref<Record<string, boolean>>({})

const loadExplanations = async () => {
  loading.value = true
  error.value = null

  try {
    const response = await fetch(`/api/scanner/explanation?days=${selectedDays.value}`)
    const data = await response.json()

    if (data.error) {
      error.value = data.error
      explanations.value = []
    } else {
      explanations.value = data.explanations
      // Sort by date descending (newest first)
      explanations.value.sort((a, b) => b.day.localeCompare(a.day))
    }
  } catch (err: any) {
    error.value = err.message || 'Failed to load explanations'
    explanations.value = []
  } finally {
    loading.value = false
  }
}

const formatDate = (dateStr: string) => {
  const date = new Date(dateStr)
  return date.toLocaleDateString('en-IN', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })
}

const toggleFullExplanation = (day: string) => {
  showFullExplanation.value[day] = !showFullExplanation.value[day]
}

onMounted(() => {
  loadExplanations()
})
</script>

<style scoped>
.daily-explanation {
  padding: 20px;
  max-width: 1400px;
  margin: 0 auto;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 30px;
}

.header h2 {
  margin: 0;
  font-size: 28px;
  color: var(--text);
}

.controls {
  display: flex;
  gap: 10px;
}

.controls select {
  padding: 8px 12px;
  border-radius: 6px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--text);
  font-size: 14px;
}

.refresh-btn {
  padding: 8px 16px;
  background: var(--brand);
  color: white;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
}

.refresh-btn:hover {
  opacity: 0.9;
}

.loading, .error {
  text-align: center;
  padding: 40px;
  font-size: 18px;
  color: var(--text);
}

.error {
  color: var(--loss);
}

.explanations-list {
  display: flex;
  flex-direction: column;
  gap: 30px;
}

.explanation-card {
  background: var(--card);
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  overflow: hidden;
  border: 1px solid var(--line);
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20px;
  border-bottom: 3px solid var(--line);
}

.card-header.up {
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: white;
}

.card-header.down {
  background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
  color: white;
}

.card-header.sideways {
  background: linear-gradient(135deg, #6b7280 0%, #4b5563 100%);
  color: white;
}

.date-title h3 {
  margin: 0 0 5px 0;
  font-size: 24px;
}

.day-type {
  font-size: 12px;
  opacity: 0.9;
  text-transform: capitalize;
}

.movement-badge {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-weight: bold;
}

.change-pts {
  font-size: 28px;
}

.change-pct {
  font-size: 18px;
  opacity: 0.9;
}

.direction-icon {
  font-size: 24px;
  margin-top: 5px;
}

.primary-reason {
  padding: 20px;
  background: var(--raised);
  border-left: 4px solid var(--brand);
}

.confidence-badge {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 12px;
  font-size: 11px;
  font-weight: bold;
  margin-bottom: 10px;
}

.confidence-badge.high {
  background: #10b981;
  color: white;
}

.confidence-badge.medium {
  background: #f59e0b;
  color: white;
}

.confidence-badge.low {
  background: #6b7280;
  color: white;
}

.reason-text {
  margin: 0;
  font-size: 18px;
  font-weight: 500;
  line-height: 1.6;
}

.section {
  padding: 20px;
  border-bottom: 1px solid var(--line);
}

.section:last-child {
  border-bottom: none;
}

.section h4 {
  margin: 0 0 15px 0;
  font-size: 18px;
  color: var(--text);
}

.factors-list,  .implications-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.factors-list li, .implications-list li {
  padding: 8px 0 8px 20px;
  position: relative;
  line-height: 1.5;
}

.factors-list li:before {
  content: '→';
  position: absolute;
  left: 0;
  color: var(--brand);
  font-weight: bold;
}

.implications-list li:before {
  content: '💡';
  position: absolute;
  left: 0;
}

.levels-summary .summary-text {
  margin: 0;
  font-size: 16px;
  line-height: 1.6;
  color: var(--text);
}

.level-detail {
  margin-bottom: 20px;
  padding: 15px;
  background: var(--raised);
  border-radius: 8px;
}

.level-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}

.level-type {
  font-weight: bold;
  font-size: 14px;
  padding: 4px 10px;
  background: var(--brand);
  color: white;
  border-radius: 4px;
}

.level-price {
  font-weight: bold;
  font-size: 16px;
  color: var(--text);
}

.level-status {
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: bold;
}

.level-status.held {
  background: #10b981;
  color: white;
}

.level-status.broken {
  background: #ef4444;
  color: white;
}

.tests-count {
  font-size: 12px;
  color: var(--muted);
}

.level-reason {
  margin: 10px 0;
  line-height: 1.6;
  color: var(--text);
}

.validation-points {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.validation-point {
  font-size: 13px;
  color: var(--muted);
}

.time-event {
  margin-bottom: 15px;
  padding: 12px;
  background: var(--raised);
  border-radius: 6px;
}

.event-time {
  font-weight: bold;
  color: var(--brand);
  margin-right: 10px;
}

.event-name {
  font-weight: 600;
  margin-right: 10px;
}

.event-price {
  color: var(--muted);
}

.event-impact {
  margin: 5px 0 0 0;
  font-size: 14px;
  color: var(--text);
}

.technical-driver {
  margin-bottom: 15px;
  padding: 12px;
  background: var(--raised);
  border-radius: 6px;
}

.tech-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.tech-factor {
  font-weight: bold;
  color: var(--text);
}

.tech-impact {
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: bold;
}

.tech-impact.bullish {
  background: #10b981;
  color: white;
}

.tech-impact.bearish {
  background: #ef4444;
  color: white;
}

.tech-impact.neutral {
  background: #6b7280;
  color: white;
}

.tech-strength {
  font-size: 12px;
  color: var(--muted);
}

.tech-desc {
  margin: 0;
  font-size: 14px;
  color: var(--text);
  line-height: 1.5;
}

.volatility-box {
  padding: 15px;
  border-radius: 6px;
  background: var(--raised);
}

.volatility-box.fear {
  border-left: 4px solid #ef4444;
}

.volatility-box.greed {
  border-left: 4px solid #10b981;
}

.volatility-box.neutral {
  border-left: 4px solid #6b7280;
}

.vix-change {
  display: inline-block;
  margin-left: 10px;
  font-weight: bold;
  color: var(--brand);
}

.flows-detail {
  display: flex;
  gap: 20px;
  margin-top: 10px;
  font-size: 14px;
  font-weight: 600;
}

.news-item {
  margin-bottom: 15px;
  padding: 12px;
  background: var(--raised);
  border-radius: 6px;
}

.news-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.news-relevance {
  font-size: 11px;
  font-weight: bold;
  padding: 2px 8px;
  background: var(--brand);
  color: white;
  border-radius: 4px;
}

.news-time {
  font-size: 12px;
  color: var(--muted);
}

.news-headline {
  margin: 8px 0;
  font-weight: 500;
  line-height: 1.5;
  color: var(--text);
}

.news-effect {
  margin: 5px 0 0 0;
  font-size: 13px;
  color: var(--muted);
  font-style: italic;
}

.trading-implications {
  background: var(--raised);
  border-left: 3px solid var(--brand);
}

.full-explanation .toggle-btn {
  width: 100%;
  padding: 12px;
  background: var(--raised);
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  color: var(--text);
}

.full-explanation .toggle-btn:hover {
  background: var(--line);
}

.full-text {
  margin-top: 15px;
  padding: 15px;
  background: var(--raised);
  border-radius: 6px;
  overflow-x: auto;
}

.full-text pre {
  margin: 0;
  white-space: pre-wrap;
  word-wrap: break-word;
  font-family: system-ui, -apple-system, sans-serif;
  font-size: 14px;
  line-height: 1.6;
  color: var(--text);
}
</style>
