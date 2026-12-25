import { act } from '@testing-library/react';
import { createLateModule } from '../src/late/late-module';
import type { OrderPages } from '../src/late/use-order-pages';

// Die nachgeladenen Seiten, deren Ankunft oder Ausbleiben der Test bestimmt. Es kommen die echten Seiten an.
export function heldOrderPages() {
  const waiting: { resolve: (pages: OrderPages) => void; reject: (error: Error) => void }[] = [];
  let calls = 0;
  const late = createLateModule<OrderPages>(
    () => {
      calls += 1;
      return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
    },
    () => undefined,
  );
  return {
    late,
    calls: () => calls,
    async arrive(): Promise<void> {
      const pages = await import('../src/late/order-pages');
      await act(async () => {
        for (const { resolve } of waiting.splice(0)) resolve(pages);
        await late.load();
      });
    },
    async fail(): Promise<void> {
      await act(async () => {
        for (const { reject } of waiting.splice(0)) reject(new TypeError('Teil fehlt'));
        await Promise.resolve();
      });
    },
  };
}
