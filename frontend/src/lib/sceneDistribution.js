import { sceneAttributes } from './searchApi'

export const sceneDistributions = (items) => {
  const counts = { timeOfDay: new Map(), weather: new Map(), sceneType: new Map() }
  for (const item of items) {
    const attributes = sceneAttributes(item)
    for (const [key, values] of Object.entries(counts)) {
      const name = attributes[key]?.toLowerCase() || 'unknown'
      values.set(name, (values.get(name) || 0) + 1)
    }
  }
  return Object.fromEntries(Object.entries(counts).map(([key, values]) => [
    key,
    [...values].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({
      name, count, pct: Math.round(count / items.length * 100)
    }))
  ]))
}
