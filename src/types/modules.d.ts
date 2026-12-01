declare module 'wink-lemmatizer' {
  const lemmatize: {
    noun(word: string): string;
    verb(word: string): string;
    adjective(word: string): string;
  };
  export default lemmatize;
}

/** Chrome / Edge built-in Translator API (on-device). Only the parts this app uses. */
interface TranslatorCreateOptions {
  sourceLanguage: string;
  targetLanguage: string;
  signal?: AbortSignal;
  monitor?: (m: EventTarget) => void;
}
interface BuiltInTranslator {
  translate(text: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface TranslatorStatic {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<
    'unavailable' | 'downloadable' | 'downloading' | 'available'
  >;
  create(options: TranslatorCreateOptions): Promise<BuiltInTranslator>;
}
// eslint-disable-next-line no-var -- a global must be declared with var
declare var Translator: TranslatorStatic | undefined;
