// Öffentlicher Test-Zugang `@fluvo/module-voice/testing`: die Attrappe des Anbieters für Tests und Vorführung. Nie aus
// Laufzeitcode des Servers importieren.
export {
  createFakeAgentAdmin,
  createFakeFallbackAgentAdmin,
  type FakeAgentAdmin,
  type FakeAgentAdminCall,
  type FakeFallbackAgentAdmin,
  type FakeFallbackAgentAdminCall,
  type FakeAgentAdminMethod,
  type FakeAgentAdminOptions,
  type FakeAgentState,
} from './fake-agent-admin.js';
export { createFakeCallHistory, type FakeCallHistory } from './fake-call-history.js';
