'use strict';

const express = require('express');
const { editResume, getUsage, testProvider } = require('./service');

const createAiRouter = ({ authenticateRequest, db }) => {
  const router = express.Router();

  router.get('/usage', authenticateRequest, async (req, res) => {
    try {
      const usage = await getUsage(db, req.user.uid);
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
      return res.status(error.statusCode || 500).json({
        code: error.code || 'AI_USAGE_FAILED',
        message: error.message || 'Unable to load AI usage.',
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
      const result = await testProvider({ provider, byokKey });
      return res.json(result);
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        code: error.code || 'AI_PROVIDER_ERROR',
        message: error.message || 'Unable to test the AI provider.',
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
      const result = await editResume({
        db,
        uid: req.user.uid,
        resumeId: req.body?.resumeId,
        resume: req.body.resume,
        instruction: req.body?.instruction,
        provider,
        byokKey: byokKey || undefined,
      });
      return res.json(result);
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        code: error.code || 'AI_REQUEST_FAILED',
        message: error.message || 'Unable to complete the AI edit.',
      });
    }
  });

  return router;
};

module.exports = { createAiRouter };
