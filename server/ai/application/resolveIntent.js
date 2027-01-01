'use strict';

const resolveIntent = (instruction, resume) => {
  const text = String(instruction || '').toLowerCase();
  const sections = resume?.content?.sections || [];
  let sectionId = null;
  let operation = null;

  if (/summary|profile|overview/.test(text)) {
    sectionId = 'summary';
    operation = 'update_summary';
  } else if (/experience|work history|job description|role/.test(text)) {
    sectionId = 'experience';
    operation = 'update_experience_description';
  } else if (/project/.test(text)) {
    sectionId = 'projects';
    operation = 'update_project_description';
  } else if (/skill|technologies|tools/.test(text)) {
    sectionId = 'skills';
    operation = 'update_skills';
  } else if (/achievement|award|accomplishment|certification/.test(text)) {
    sectionId = 'achievements';
    operation = 'update_achievement_description';
  }

  if (!sectionId) {
    sectionId = 'summary';
    operation = 'update_summary';
  }

  const section = sections.find((entry) => entry.id === sectionId) || null;
  return {
    operation,
    sectionId,
    itemId: section?.items?.length === 1 ? section.items[0].id : null,
  };
};

module.exports = { resolveIntent };
