import { FALLBACK_MODEL, parseModelIds, pickCheapestModel } from './chatgpt-models'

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

describe('pickCheapestModel', () => {
  it('prefers nano, then mini, keeping the account order on ties', () => {
    expect(pickCheapestModel(['gpt-5.5', 'gpt-5.5-mini', 'gpt-5.4-nano', 'gpt-5.5-nano'])).toBe(
      'gpt-5.4-nano',
    )
    expect(pickCheapestModel(['gpt-5.5', 'gpt-5.5-mini'])).toBe('gpt-5.5-mini')
    expect(pickCheapestModel(['gpt-5.5'])).toBe('gpt-5.5')
  })

  it('never picks a model that is not a general text model', () => {
    expect(
      pickCheapestModel([
        'text-embedding-3-small',
        'gpt-4o-mini-tts',
        'gpt-4o-mini-transcribe',
        'gpt-image-1-mini',
        'gpt-realtime-mini',
        'gpt-5.5',
      ]),
    ).toBe('gpt-5.5')
    expect(pickCheapestModel(['text-embedding-3-small'])).toBeNull()
    expect(pickCheapestModel([])).toBeNull()
  })

  it('has a fallback that is itself a cheap text model', () => {
    expect(pickCheapestModel([FALLBACK_MODEL])).toBe(FALLBACK_MODEL)
  })
})
