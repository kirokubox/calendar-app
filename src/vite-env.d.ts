/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 旧URLの移行専用ビルド（.env.legacy） */
  readonly VITE_LEGACY_MODE?: string;
  /** 移る先の新URL（.env.legacy） */
  readonly VITE_NEW_APP_URL?: string;
}
