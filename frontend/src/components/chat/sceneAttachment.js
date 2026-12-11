export const SCENE_ATTACHMENT_EVENT = 'scenesearch:attach-scene'

const uuidPattern = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/.source
const sceneIdPattern = new RegExp(`^${uuidPattern}$`, 'i')
const sceneIdsInText = new RegExp(`\\b${uuidPattern}\\b`, 'gi')

export const isSceneId = (value) => sceneIdPattern.test(value)

export function parseSceneMessage(message) {
  const ids = [...new Set((message.match(sceneIdsInText) || []).map(id => id.toLowerCase()))]
  const question = message.replace(sceneIdsInText, '').replace(/[ \t]{2,}/g, ' ').trim()
  return { ids, question }
}

export const attachSceneToChat = (id, searchMeta = null) => {
  window.dispatchEvent(new CustomEvent(SCENE_ATTACHMENT_EVENT, { detail: { id, searchMeta } }))
}
