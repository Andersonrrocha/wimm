import { looksLikeEventStream, parseResponseStream } from './chatgpt-stream'

const event = (data: Record<string, unknown>, name?: string) =>
  `${name === undefined ? '' : `event: ${name}\n`}data: ${JSON.stringify(data)}\n\n`

describe('parseResponseStream', () => {
  it('keeps the final response object and the event types, in order', () => {
    const answer = parseResponseStream(
      event({ type: 'response.created', response: { id: 'r' } }) +
        event({ type: 'response.output_text.delta', delta: 'he' }) +
        event({ type: 'response.output_text.delta', delta: 'llo' }) +
        event({ type: 'response.completed', response: { id: 'r', model: 'm' } }) +
        'data: [DONE]\n\n',
    )
    expect(answer.response).toEqual({ id: 'r', model: 'm' })
    expect(answer.deltaText).toBe('hello')
    expect(answer.failure).toBeNull()
    expect(answer.eventTypes).toEqual([
      'response.created',
      'response.output_text.delta',
      'response.completed',
    ])
  })

  it('reads a failure from response.failed and from an error event', () => {
    expect(
      parseResponseStream(
        event({ type: 'response.failed', response: { error: { code: 'subscription_sharing_user_not_eligible' } } }),
      ).failure,
    ).toEqual({ code: 'subscription_sharing_user_not_eligible' })
    expect(parseResponseStream(event({ type: 'error', code: 'invalid_request' })).failure).toEqual({
      code: 'invalid_request',
    })
    expect(
      parseResponseStream(event({ error: { code: 'nested' } }, 'error')).failure,
    ).toEqual({ code: 'nested' })
  })

  it('takes the type from the event line when the data has none, and skips junk', () => {
    const answer = parseResponseStream(
      'data: not json\n\n' + event({ delta: 'x' }, 'response.output_text.delta') + ': comment\n\n',
    )
    expect(answer.eventTypes).toEqual(['response.output_text.delta'])
  })

  it('handles CRLF line endings', () => {
    const answer = parseResponseStream(
      'event: response.completed\r\ndata: {"type":"response.completed","response":{"id":"r"}}\r\n\r\n',
    )
    expect(answer.response).toEqual({ id: 'r' })
  })
})

describe('looksLikeEventStream', () => {
  it('trusts the content type, and otherwise the start of the body', () => {
    expect(looksLikeEventStream('text/event-stream; charset=utf-8', '')).toBe(true)
    expect(looksLikeEventStream('', 'event: x\ndata: {}')).toBe(true)
    expect(looksLikeEventStream('application/json', '{"a":1}')).toBe(false)
  })
})
