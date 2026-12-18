import type {
  BackupsApi,
  ChatGptSignInApi,
  CsvMappingApi,
  LocalApi,
  ProfilesApi,
  TokenStore,
  UpdaterApi,
} from '../../preload/index'

declare global {
  interface Window {
    tokenStore: TokenStore
    updater: UpdaterApi
    localApi: LocalApi
    profiles: ProfilesApi
    backups: BackupsApi
    csvMapping: CsvMappingApi
    /** Hosted (login) package only. */
    chatgptSignIn?: ChatGptSignInApi
  }
}

export {}
