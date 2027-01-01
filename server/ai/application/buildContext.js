'use strict';

const { enforceTokenBudget, getOperationBudget } = require('./tokenBudget');

const buildContext = (resume, intent, env = process.env) => {
  const sections = resume?.content?.sections || [];
  const sectionIndex = sections.findIndex((section) => section.id === intent.sectionId);
  const target = sectionIndex >= 0 ? sections[sectionIndex] : null;
  const supporting = sections
    .filter((section, index) => section.enabled && (
      index === sectionIndex - 1 || index === sectionIndex + 1
    ))
    .map((section) => ({
      id: section.id,
      name: section.name,
      items: section.items,
    }));

  const optional = sections
    .filter((section, index) => section.enabled
      && sectionIndex >= 0
      && index !== sectionIndex
      && index !== sectionIndex - 1
      && index !== sectionIndex + 1)
    .slice(0, 2)
    .map((section) => ({
      id: section.id,
      name: section.name,
      itemCount: (section.items || []).length,
    }));

  const context = {
    required: intent.operation ? {
      operation: intent.operation,
      instructionTarget: intent.itemId,
    } : null,
    target: target ? {
      id: target.id,
      name: target.name,
      items: target.items,
    } : null,
    supporting,
    optional,
  };
  const budget = getOperationBudget(intent.operation, env);
  return enforceTokenBudget(context, budget);
};

module.exports = { buildContext };
