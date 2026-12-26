export declare const LEGACY_ENV_NAMES: readonly string[];
export declare function findLegacyEnvNames(
  env: Readonly<Record<string, string | undefined>>,
): string[];
export declare function newNameOf(name: string): string;
export declare function legacyEnvMessage(names: readonly string[]): string;
export declare function assertNoLegacyEnv(env: Readonly<Record<string, string | undefined>>): void;
