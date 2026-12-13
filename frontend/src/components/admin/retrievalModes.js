// Search modes implemented by app/search/engine.py.
export const DEFAULT_RETRIEVAL_MODE = 'siglip_qwen_rrf'

export const RETRIEVAL_MODES = [
  {
    id: 'siglip',
    name: 'SigLIP',
    family: 'Single-signal retrieval',
    description: 'Ranks indexed scene chunks by similarity to their SigLIP visual vectors.'
  },
  {
    id: 'qwen',
    name: 'Qwen',
    family: 'Single-signal retrieval',
    description: 'Ranks indexed scene chunks by similarity to their Qwen3-VL visual vectors.'
  },
  {
    id: 'caption',
    name: 'Caption',
    family: 'Single-signal retrieval',
    description: 'Searches the Qwen vectors of scene captions marked ready during indexing.'
  },
  {
    id: 'siglip_qwen_rrf',
    name: 'SigLIP + Qwen (RRF)',
    family: 'Rank fusion',
    description: 'Combines the SigLIP and Qwen result rankings with Reciprocal Rank Fusion (k = 60).'
  },
  {
    id: 'qwen_caption_rrf',
    name: 'Qwen + Caption (RRF)',
    family: 'Rank fusion',
    description: 'Combines the Qwen and caption result rankings with Reciprocal Rank Fusion (k = 60).'
  }
]

export const EVALUATION_METRICS = [
  { name: 'Precision@5 / @10', description: 'Relevant returned results divided by the requested cutoff.' },
  { name: 'Recall@50', description: 'Known relevant videos found among the first 50 results.' },
  { name: 'nDCG@10', description: 'Ranking quality in the first 10 results using each MOT query’s relevance judgments.' },
  { name: 'MRR', description: 'How early the first relevant result appears.' },
  { name: 'Latency p50 / p95', description: 'Median and 95th-percentile search engine time in the evaluation run.' }
]

export const EVALUATION_BANDS = [
  { id: 'object', name: 'Object', groundTruth: 'Independent MOT object annotations.' },
  { id: 'compositional', name: 'Compositional', groundTruth: 'Combinations of predicates backed by independent labels.' },
  { id: 'behavioural', name: 'Behavioural', groundTruth: 'MOT trajectories evaluated with geometric rules.' },
  { id: 'attribute', name: 'Attribute', groundTruth: 'Unavailable when labels would be derived from the captions being searched.' }
]
