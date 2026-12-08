// src/services/aiConsoleApi.js
/**
 * The dashboard's Ops Assistant panel. It asks the same assistant as the robot in the top bar
 * (POST /api/ai/assistant), which looks records up as the signed-in person and can only read.
 */

const API_BASE = import.meta.env.VITE_API_URL || '/api';

export async function askOpsAssistant({ role, query, context = {} }) {
  const where = [context.locationId && `location ${context.locationId}`, context.division && context.division !== 'ALL' && `division ${context.division}`].filter(Boolean).join(', ');
  const question = where ? `${query}\n\n(I am looking at the operations dashboard${role ? ` as ${role}` : ''}, for ${where}.)` : query;
  try {
    const response = await fetch(`${API_BASE}/ai/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: question }], config: { temperature: 0.3, maxTokens: 700 }, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
    const data = await response.json().catch(() => ({}));
    // A refusal is shown as the server words it; any other failure means the assistant cannot answer now.
    if (response.status === 403 && data.error) return { answer: data.error, suggestedActions: [], unavailable: true };
    if (!response.ok) return notConnected();
    return { answer: data.content || 'No answer came back. Please ask again.', suggestedActions: [] };
  } catch {
    return notConnected();
  }
}

// No assistant is connected. Say so; never invent an answer or a figure.
function notConnected() {
  return { answer: 'The assistant is not connected, so there is no answer. Use the figures on this dashboard and the screens they open.', suggestedActions: [], unavailable: true };
}
