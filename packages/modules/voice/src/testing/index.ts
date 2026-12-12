// Öffentlicher Test-Zugang `@fluvo/module-voice/testing`: die Attrappe des Anbieters für Tests und Vorführung. Nie aus
// Laufzeitcode des Servers importieren.
export {
  createFakeAgentAdmin,
  type FakeAgentAdmin,
  type FakeAgentAdminCall,
  type FakeAgentAdminMethod,
  type FakeAgentAdminOptions,
  type FakeAgentState,
} from './fake-agent-admin.js';
export { createFakeCallHistory, type FakeCallHistory } from './fake-call-history.js';
