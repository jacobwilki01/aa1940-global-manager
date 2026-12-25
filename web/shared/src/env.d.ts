/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Origin of the API when it isn't served from the same origin as the page, e.g. https://api.example.com */
  readonly VITE_API_BASE?: string;
}
