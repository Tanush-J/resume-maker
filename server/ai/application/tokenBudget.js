'use strict';

const estimateTokens = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value || {});
  return Math.ceil(text.length / 4);
};

const CONTEXT_BUDGETS = Object.freeze({
  update_summary: 900,
  update_experience_description: 1800,
  update_project_description: 1500,
  update_skills: 700,
  update_achievement_description: 1000,
});

const getOperationBudget = (operation, env = process.env) => {
  const configured = Number(env.AI_CONTEXT_BUDGET_DEFAULT);
  const hasConfigured = Number.isFinite(configured) && configured > 0;
  if (CONTEXT_BUDGETS[operation]) {
    return hasConfigured ? Math.min(CONTEXT_BUDGETS[operation], configured) : CONTEXT_BUDGETS[operation];
  }
  return hasConfigured ? configured : 12000;
};

const enforceTokenBudget = (context, budget) => {
  const numericBudget = Number(budget);
  if (!Number.isFinite(numericBudget) || numericBudget <= 0) {
    return context;
  }

  if (estimateTokens(context) <= numericBudget) return context;

  // Drop optional context first, preserving required, target, and supporting.
  const withoutOptional = {
    required: context.required || null,
    target: context.target || null,
    supporting: context.supporting || [],
  };
  if (estimateTokens(withoutOptional) <= numericBudget) return withoutOptional;

  // Drop supporting context next, preserving required and full target items.
  const targetWithItems = {
    required: context.required || null,
    target: context.target || null,
  };
  if (estimateTokens(targetWithItems) <= numericBudget) return targetWithItems;

  if (context.target) {
    const targetOnly = {
      required: context.required || null,
      target: {
        id: context.target.id,
        name: context.target.name,
        itemCount: (context.target.items || []).length,
      },
    };
    if (estimateTokens(targetOnly) <= numericBudget) return targetOnly;
  }

  return {
    required: context.required ? { operation: context.required.operation } : null,
  };
};

module.exports = {
  CONTEXT_BUDGETS,
  enforceTokenBudget,
  estimateTokens,
  getOperationBudget,
};
