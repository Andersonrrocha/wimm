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
})

describe('rankModelCandidates', () => {
  it('puts small Codex models first, then Codex, nano, mini, the rest, and -max last', () => {
    expect(
      rankModelCandidates(
        ['gpt-5.5', 'gpt-5.5-codex-max', 'gpt-5.5-mini', 'gpt-5.5-nano', 'gpt-5.5-codex', 'gpt-5.5-codex-mini'],
      ).slice(0, 5),
    ).toEqual(['gpt-5.5-codex-mini', 'gpt-5.1-codex-mini', 'gpt-5-codex-mini', 'gpt-5.5-codex', 'gpt-5.2-codex'])
  })

  it("keeps the account's ids ahead of the known ones within a rank", () => {
    expect(rankModelCandidates(['gpt-6-codex-mini'])[0]).toBe('gpt-6-codex-mini')
  })

  it('falls back to the known Codex ids when the account lists nothing', () => {
    expect(rankModelCandidates([])).toEqual(
      KNOWN_PLAN_MODELS.slice(0, MAX_MODEL_ATTEMPTS),
    )
  })

  it('leaves out refused models, duplicates and models that are not general text models', () => {
    const ranked = rankModelCandidates(
      [
        'text-embedding-3-small',
        'gpt-4o-mini-tts',
        'gpt-4o-mini-transcribe',
        'gpt-image-1-mini',
        'gpt-realtime-mini',
        'gpt-5.1-codex-mini',
      ],
      new Set(['gpt-5-codex-mini']),
    )
    expect(ranked[0]).toBe('gpt-5.1-codex-mini')
    expect(ranked).not.toContain('gpt-5-codex-mini')
    expect(ranked.filter((id) => id === 'gpt-5.1-codex-mini')).toHaveLength(1)
    expect(ranked.some((id) => /embedding|tts|transcribe|image|realtime/.test(id))).toBe(false)
  })

  it('never returns more than MAX_MODEL_ATTEMPTS', () => {
    const many = Array.from({ length: 20 }, (_, n) => `gpt-${n}-codex-mini`)
    expect(rankModelCandidates(many)).toHaveLength(MAX_MODEL_ATTEMPTS)
  })
})
