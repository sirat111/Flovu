export declare const OPERATOR_E2E_HOST: 'operator.localhost';
export declare function checkOperatorE2eEnv(
  env: Readonly<Record<string, string | undefined>>,
): { readonly ok: true } | { readonly ok: false; readonly message: string };
