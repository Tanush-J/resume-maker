'use strict';

const timeoutFetch = async (url, options, timeoutMs) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === 'AbortError') {
      const err = new Error('The AI provider timed out.');
      err.statusCode = 504;
      err.code = 'AI_PROVIDER_TIMEOUT';
      throw err;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
};

const parseProviderError = async (response) => {
  await response.text().catch(() => '');
  const err = new Error('The AI provider request failed.');
  err.statusCode = response.status === 429 ? 429 : 502;
  err.code = response.status === 429 ? 'AI_PROVIDER_RATE_LIMIT' : 'AI_PROVIDER_ERROR';
  return err;
};

class GeminiProvider {
  constructor({ apiKey, model, timeoutMs }) {
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async generateEdit({ systemPrompt, resume, instruction }) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const generationConfig = {
      responseMimeType: 'application/json',
      maxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS || 800),
      temperature: 0.2,
    };
    const payload = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{
        role: 'user',
        parts: [{ text: `RESUME_CONTEXT:\n${JSON.stringify(resume)}\n\nINSTRUCTION:\n${instruction}` }],
      }],
      generationConfig,
    };
    let response;
    try {
      response = await timeoutFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify(payload),
      }, this.timeoutMs);
    } catch (error) {
      error.providerDiagnostics = { payload, generationConfig, responseStatus: error.statusCode || null };
      throw error;
    }

    if (!response.ok) {
      const error = await parseProviderError(response);
      error.providerDiagnostics = { payload, generationConfig, responseStatus: response.status };
      throw error;
    }
    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
    if (!text) {
      const err = new Error('The AI provider returned an empty response.');
      err.statusCode = 502;
      err.code = 'EMPTY_AI_RESPONSE';
      throw err;
    }
    return {
      text,
      providerDiagnostics: {
        payload,
        generationConfig,
        responseStatus: response.status,
      },
      usage: data.usageMetadata ? {
        inputTokens: data.usageMetadata.promptTokenCount,
        outputTokens: data.usageMetadata.candidatesTokenCount,
      } : {},
    };
  }

  async testConnection() {
    const response = await timeoutFetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
          generationConfig: { maxOutputTokens: 8, temperature: 0 },
        }),
      },
      this.timeoutMs,
    );
    if (!response.ok) throw await parseProviderError(response);
  }
}

class OpenRouterProvider {
  constructor({ apiKey, model, timeoutMs }) {
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async generateEdit({ systemPrompt, resume, instruction }) {
    const generationConfig = {
      response_format: { type: 'json_object' },
      max_tokens: Number(process.env.AI_MAX_OUTPUT_TOKENS || 800),
      temperature: 0.2,
    };
    const payload = {
      model: this.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `RESUME_CONTEXT:\n${JSON.stringify(resume)}\n\nINSTRUCTION:\n${instruction}` },
      ],
      ...generationConfig,
    };
    let response;
    try {
      response = await timeoutFetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.APP_URL || 'http://localhost:5173',
        'X-Title': 'Resume Maker',
      },
        body: JSON.stringify(payload),
      }, this.timeoutMs);
    } catch (error) {
      error.providerDiagnostics = { payload, generationConfig, responseStatus: error.statusCode || null };
      throw error;
    }

    if (!response.ok) {
      const error = await parseProviderError(response);
      error.providerDiagnostics = { payload, generationConfig, responseStatus: response.status };
      throw error;
    }
    const data = await response.json();
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) {
      const err = new Error('The AI provider returned an empty response.');
      err.statusCode = 502;
      err.code = 'EMPTY_AI_RESPONSE';
      throw err;
    }
    return {
      text,
      providerDiagnostics: {
        payload,
        generationConfig,
        responseStatus: response.status,
      },
      usage: data.usage ? {
        inputTokens: data.usage.prompt_tokens,
        outputTokens: data.usage.completion_tokens,
      } : {},
    };
  }

  async testConnection() {
    const response = await timeoutFetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.APP_URL || 'http://localhost:5173',
        'X-Title': 'Resume Maker',
      },
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        max_tokens: 8,
        temperature: 0,
      }),
    }, this.timeoutMs);
    if (!response.ok) throw await parseProviderError(response);
  }
}

const createProvider = ({ provider, apiKey, timeoutMs }) => {
  if (provider === 'gemini') {
    return new GeminiProvider({
      apiKey,
      model: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
      timeoutMs,
    });
  }
  if (provider === 'openrouter') {
    return new OpenRouterProvider({
      apiKey,
      model: process.env.OPENROUTER_MODEL || 'openrouter/free',
      timeoutMs,
    });
  }
  const err = new Error('Unsupported AI provider.');
  err.statusCode = 422;
  err.code = 'INVALID_PROVIDER';
  throw err;
};

module.exports = { createProvider };
