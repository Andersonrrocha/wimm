import {
  KNOWN_PLAN_MODELS,
  MAX_MODEL_ATTEMPTS,
  parseModelIds,
  rankModelCandidates,
} from './chatgpt-models'

describe('parseModelIds', () => {
  it('reads the documented { data: [{ id }] } shape', () => {
    expect(parseModelIds({ object: 'list', data: [{ id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b'])
  })

  it('leaves out entries marked hidden, and accepts a models array of slugs or strings', () => {
    expect(
      parseModelIds({
        models: [
          { slug: 'shown' },
          { slug: 'gone', visible: false },
          { slug: 'hidden', visibility: 'hidden' },
          'plain',
          { slug: 'shown' },
        ],
      }),
    ).toEqual(['shown', 'plain'])
  })

  it('yields nothing for anything it cannot read', () => {
    expect(parseModelIds(null)).toEqual([])
    expect(parseModelIds({ data: 'x' })).toEqual([])
    expect(parseModelIds([{ id: 'x' }])).toEqual([])
  })

  it('reads the plan catalog shape and skips hidden or API-unsupported models', () => {
    expect(
      parseModelIds({
        models: [
          { slug: 'gpt-6-luna', visibility: 'list', supported_in_api: true },
          { slug: 'gpt-reserve', visibility: 'hide', supported_in_api: true },
          { slug: 'gpt-old', visibility: 'list', supported_in_api: false },
        ],
      }),
    ).toEqual(['gpt-6-luna'])
  })
})

describe('rankModelCandidates', () => {
  // The catalog a plan token returned on 2026-12-18, in its priority order.
  const CATALOG = [
    'gpt-6.3-astra',
    'gpt-6.2-astra',
    'gpt-6.2-sol',
    'gpt-6.1-terra',
    'gpt-6.1-sol',
    'gpt-6-astra',
    'gpt-6-sol',
    'gpt-6-luna',
    'gpt-5.6-luna',
  ]

  it('puts the small tiers first, keeping the account order within a rank', () => {
    expect(rankModelCandidates(CATALOG).slice(0, 3)).toEqual([
      'gpt-6-luna',
      'gpt-5.6-luna',
      'gpt-6.3-astra',
    ])
    expect(rankModelCandidates(['gpt-x', 'gpt-x-mini', 'gpt-x-nano'])).toEqual([
      'gpt-x-mini',
      'gpt-x-nano',
      'gpt-x',
    ])
  })

  it('puts -max variants last', () => {
    expect(rankModelCandidates(['gpt-x-max', 'gpt-x'])).toEqual(['gpt-x', 'gpt-x-max'])
  })

  it('uses the known plan ids only when the account lists nothing', () => {
    expect(rankModelCandidates([])).toEqual([...KNOWN_PLAN_MODELS])
    expect(rankModelCandidates(['gpt-6.2-sol'])).toEqual(['gpt-6.2-sol'])
  })

  it('leaves out refused models, duplicates, helpers and non-text models', () => {
    const ranked = rankModelCandidates(
      [
        'text-embedding-3-small',
        'gpt-4o-mini-tts',
        'gpt-4o-mini-transcribe',
        'gpt-image-1-mini',
        'gpt-realtime-mini',
        'codex-auto-review',
        'gpt-6-luna',
        'gpt-6-luna',
        'gpt-5.6-luna',
      ],
      new Set(['gpt-6-luna']),
    )
    expect(ranked).toEqual(['gpt-5.6-luna'])
  })

  it('never returns more than MAX_MODEL_ATTEMPTS', () => {
    expect(rankModelCandidates(CATALOG)).toHaveLength(MAX_MODEL_ATTEMPTS)
  })
})
