'use strict';

const express = require('express');
const { resumeAI } = require('./index');
const { adaptAiError } = require('./compatibility/errorAdapter');
const { validateAiConfig } = require('./application/validateConfig');

validateAiConfig(process.env);

const createAiRouter = ({ authenticateRequest, db }) => {
  const router = express.Router();

  router.get('/usage', authenticateRequest, async (req, res) => {
    try {
      const usage = await resumeAI.execute({
        operation: 'usage',
        db,
        userId: req.user.uid,
      });
      const limit = Number(process.env.AI_SHARED_MONTHLY_REQUEST_LIMIT || 10);
      const currentMonth = new Date().toISOString().slice(0, 7);
      const used = usage.month === currentMonth ? Number(usage.sharedUsed || 0) : 0;
      return res.json({
        month: currentMonth,
        sharedUsed: used,
        sharedLimit: limit,
        sharedRemaining: Math.max(limit - used, 0),
      });
    } catch (error) {
      const adapted = adaptAiError(error, 'AI_USAGE_FAILED', 'Unable to load AI usage.');
      return res.status(adapted.statusCode).json({
        code: adapted.code,
        message: adapted.message,
      });
    }
  });

  router.get('/settings', authenticateRequest, (_req, res) => {
    res.json({
      defaultProvider: process.env.AI_DEFAULT_PROVIDER || 'gemini',
      sharedConfigured: Boolean(
        (process.env.AI_DEFAULT_PROVIDER || 'gemini') === 'gemini'
          ? process.env.GEMINI_API_KEY
          : process.env.OPENROUTER_API_KEY
      ),
      byokSupported: ['gemini', 'openrouter'],
      keyStorage: 'session-only',
    });
  });

  router.post('/settings/test', authenticateRequest, async (req, res) => {
    try {
      const provider = req.body?.provider;
      if (!['gemini', 'openrouter'].includes(provider)) {
        return res.status(422).json({ code: 'INVALID_PROVIDER', message: 'Unsupported AI provider.' });
      }
      const byokKey = typeof req.body?.byokKey === 'string' ? req.body.byokKey.trim() : '';
      if (!byokKey) {
        return res.status(422).json({
          code: 'BYOK_KEY_REQUIRED',
          message: 'An API key is required to test the provider.',
        });
      }
      const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
      const result = await resumeAI.execute({
        operation: 'testProvider',
        userId: req.user.uid,
        provider,
        byokKey,
        ...(sessionId ? { sessionId } : {}),
      });
      return res.json(result);
    } catch (error) {
      const adapted = adaptAiError(error, 'AI_PROVIDER_ERROR', 'Unable to test the AI provider.');
      return res.status(adapted.statusCode).json({
        code: adapted.code,
        message: adapted.message,
      });
    }
  });

  router.delete('/settings/key', authenticateRequest, (_req, res) => {
    return res.status(204).end();
  });

  router.post('/edit', authenticateRequest, async (req, res) => {
    try {
      const provider = req.body?.provider;
      if (!['gemini', 'openrouter'].includes(provider)) {
        return res.status(422).json({ code: 'INVALID_PROVIDER', message: 'Unsupported AI provider.' });
      }
      const byokKey = typeof req.body?.byokKey === 'string' ? req.body.byokKey.trim() : '';
      if (typeof req.body?.resumeId !== 'string' || !req.body.resumeId) {
        return res.status(422).json({
          code: 'INVALID_RESUME_ID',
          message: 'A resume ID is required.',
        });
      }
      if (!req.body?.resume || typeof req.body.resume !== 'object') {
        return res.status(422).json({
          code: 'INVALID_RESUME',
          message: 'A current resume draft is required.',
        });
      }
      const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
      const result = await resumeAI.execute({
        operation: 'edit',
        db,
        userId: req.user.uid,
        resumeId: req.body?.resumeId,
        resume: req.body.resume,
        instruction: req.body?.instruction,
        provider,
        byokKey: byokKey || undefined,
        ...(sessionId ? { sessionId } : {}),
      });
      return res.json(result);
    } catch (error) {
      const adapted = adaptAiError(error, 'AI_REQUEST_FAILED', 'Unable to complete the AI edit.');
      return res.status(adapted.statusCode).json({
        code: adapted.code,
        message: adapted.message,
      });
    }
  });

  return router;
};

module.exports = { createAiRouter };
