import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator'

/**
 * What the desktop's loopback listener received from ChatGPT sign-in, handed
 * to the server to finish it. Only a loopback redirect is accepted: the code
 * was issued for the user's own computer, and the server never acts as a
 * code exchanger for any other address.
 */
export class ChatGptRelayDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  code!: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  clientId!: string

  /** PKCE verifier: RFC 7636 unreserved characters, 43 to 128 long. */
  @IsString()
  @Matches(/^[A-Za-z0-9._~-]{43,128}$/)
  verifier!: string

  @IsString()
  @Matches(/^http:\/\/127\.0\.0\.1:\d{1,5}\/auth\/callback$/)
  redirectUri!: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  nonce!: string
}
