'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// Require server modules
const { getTemplateRenderer, listTemplateRenderers } = require('../templates/registry');
require('../templates/classic');
require('../templates/professional');

const sampleResume = {
  schemaVersion: 2,
  id: 'test-resume-1',
  ownerId: 'user-123',
  name: 'Test Resume',
  templateId: 'professional',
  templateVersion: 1,
  content: {
    header: {
      name: 'Jane Doe',
      title: 'Senior Software Engineer',
      contact: '+1 234 567 890',
      email: 'jane@example.com',
      link: 'https://linkedin.com/in/janedoe',
      location: 'San Francisco, CA',
    },
    sections: [
      {
        id: 'summary',
        record: 'SummarySection',
        enabled: true,
        column: 0,
        name: 'Summary',
        items: [{ id: 'sum-1', text: 'Experienced software engineer specializing in distributed systems.' }],
      },
      {
        id: 'experience',
        record: 'ExperienceSection',
        enabled: true,
        column: 0,
        name: 'Experience',
        items: [
          {
            id: 'exp-1',
            designation: 'Staff Engineer',
            company: 'Acme Corp',
            start: '2021',
            end: 'Present',
            location: 'Remote',
            description: ['Architected cloud infrastructure.', 'Reduced latencies by 40%.'],
          },
        ],
      },
      {
        id: 'skills',
        record: 'SkillsSection',
        enabled: true,
        column: 0,
        name: 'Skills',
        items: [{ id: 'sk-1', tags: ['TypeScript', 'Node.js', 'React', 'Go'] }],
      },
    ],
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

test('Template registry contains both Classic and Professional v1', () => {
  const templates = listTemplateRenderers();
  const ids = templates.map((t) => `${t.id}:v${t.version}`);

  assert.ok(ids.includes('classic:v1'), 'classic:v1 must be registered');
  assert.ok(ids.includes('professional:v1'), 'professional:v1 must be registered');
});

test('getTemplateRenderer returns renderer for known templates', () => {
  const classic = getTemplateRenderer('classic', 1);
  assert.equal(typeof classic.render, 'function');

  const professional = getTemplateRenderer('professional', 1);
  assert.equal(typeof professional.render, 'function');
});

test('getTemplateRenderer throws 422 for unknown template or version', () => {
  assert.throws(
    () => getTemplateRenderer('nonexistent', 1),
    (err) => err.statusCode === 422 && /Unsupported resume template/i.test(err.message),
  );

  assert.throws(
    () => getTemplateRenderer('classic', 99),
    (err) => err.statusCode === 422 && /Unsupported resume template/i.test(err.message),
  );
});

test('Professional renderer produces HTML containing header title, summary, and skills', () => {
  const renderer = getTemplateRenderer('professional', 1);
  const { html, css } = renderer.render(sampleResume);

  assert.ok(html.includes('Jane Doe'), 'Must render name');
  assert.ok(html.includes('Senior Software Engineer'), 'Must render job title');
  assert.ok(html.includes('Experienced software engineer'), 'Must render summary');
  assert.ok(html.includes('Staff Engineer'), 'Must render experience designation');
  assert.ok(html.includes('TypeScript'), 'Must render skill tags');
  assert.ok(html.includes('professionalTemplate'), 'Must wrap in professionalTemplate class');
  assert.ok(css.includes('.professionalTemplate'), 'CSS must include scoped professional styles');
});

test('Classic renderer produces HTML containing summary when present', () => {
  const classicResume = { ...sampleResume, templateId: 'classic' };
  const renderer = getTemplateRenderer('classic', 1);
  const { html } = renderer.render(classicResume);

  assert.ok(html.includes('Jane Doe'), 'Must render name');
  assert.ok(html.includes('Experienced software engineer'), 'Must render summary');
});

test('Classic renderer only separates Experience, visible Projects, and Social entries', () => {
  const classicResume = {
    ...sampleResume,
    templateId: 'classic',
    content: {
      ...sampleResume.content,
      sections: [
        {
          id: 'experience',
          enabled: true,
          column: 0,
          items: [
            { id: 'exp-1', designation: 'Engineer', description: ['First bullet', 'Second bullet'] },
            { id: 'exp-2', designation: 'Lead Engineer', description: ['Third bullet'] },
          ],
        },
        {
          id: 'projects',
          enabled: true,
          column: 0,
          items: [
            { id: 'project-hidden', show: false, title: 'Hidden', description: ['Hidden bullet'] },
            { id: 'project-1', show: true, title: 'Project One', description: ['First project bullet', 'Second project bullet'] },
            { id: 'project-2', show: true, title: 'Project Two', description: ['Third project bullet'] },
          ],
        },
        {
          id: 'social',
          enabled: true,
          column: 1,
          items: [
            { id: 'social-1', name: 'LinkedIn', link: 'https://example.com/one', icon: 'fa-brands fa-linkedin' },
            { id: 'social-2', name: 'GitHub', link: 'https://example.com/two', icon: 'fa-brands fa-github' },
            { id: 'social-empty', name: '', link: '', icon: 'fa-solid fa-link' },
          ],
        },
        {
          id: 'education',
          enabled: true,
          column: 1,
          items: [
            { id: 'education-1', show: true, degree: 'Degree One', location: 'School One', gpa: {} },
            { id: 'education-2', show: true, degree: 'Degree Two', location: 'School Two', gpa: {} },
          ],
        },
        {
          id: 'trainingCourses',
          enabled: true,
          column: 1,
          items: [
            { id: 'course-1', show: true, title: 'Course One' },
            { id: 'course-2', show: true, title: 'Course Two' },
          ],
        },
        {
          id: 'achievements',
          enabled: true,
          column: 1,
          items: [
            { id: 'achievement-1', title: 'Achievement One' },
            { id: 'achievement-2', title: 'Achievement Two' },
          ],
        },
      ],
    },
  };
  const renderer = getTemplateRenderer('classic', 1);
  const layoutPlan = {
    pages: [{
      regions: [
        {
          id: 'main',
          blocks: [
            { id: 'experience-heading' },
            { id: 'exp-1-head' },
            { id: 'exp-1-bullet-1' },
            { id: 'experience-exp-2-separator' },
            { id: 'exp-2-head' },
            { id: 'projects-heading' },
            { id: 'project-1-head' },
            { id: 'project-1-bullet-1' },
            { id: 'projects-project-2-separator' },
            { id: 'project-2-head' },
          ],
        },
        {
          id: 'sidebar',
          blocks: [
            { id: 'social-heading' },
            { id: 'social-0' },
            { id: 'social-1-separator' },
            { id: 'social-1' },
            { id: 'education-heading' },
            { id: 'education-0' },
            { id: 'education-1' },
            { id: 'trainingCourses-heading' },
            { id: 'trainingCourses-0' },
            { id: 'trainingCourses-1' },
            { id: 'achievements-heading' },
            { id: 'achievements-0' },
            { id: 'achievements-1' },
          ],
        },
      ],
    }],
  };

  const countSeparators = (html) => (html.match(/class="itemSeperator"/g) || []).length;
  const { html: planDrivenHtml } = renderer.render(classicResume, layoutPlan);
  const { html: fallbackHtml } = renderer.render(classicResume);

  assert.equal(countSeparators(planDrivenHtml), 3, 'Plan-driven output should separate only Experience, Projects, and Social');
  assert.equal(countSeparators(fallbackHtml), 3, 'Fallback output should separate only Experience, Projects, and Social');
  const firstSeparatorIndex = planDrivenHtml.indexOf('class="itemSeperator"');
  assert.ok(planDrivenHtml.indexOf('First bullet') < firstSeparatorIndex);
  assert.ok(firstSeparatorIndex < planDrivenHtml.indexOf('Third bullet'));
  const socialItemLayout = /class="socialIconContainer"><i class="fa-brands fa-linkedin"><\/i><div class="linkField"><p>LinkedIn<\/p><span>https:\/\/example\.com\/one<\/span><\/div><\/div>/;
  assert.match(planDrivenHtml, socialItemLayout);
  assert.match(fallbackHtml, socialItemLayout);
});

test('Classic renderer applies resume design overrides and layout-plan page geometry', () => {
  const classicResume = {
    ...sampleResume,
    templateId: 'classic',
    designOverrides: {
      fontFamily: 'Georgia',
      fontSize: 12,
      lineHeight: 1.4,
      sectionSpacing: 18,
      itemSpacing: 10,
      sidebarWidth: 35,
      pageMargin: 48,
    },
  };
  const layoutPlan = {
    templateId: 'classic',
    templateVersion: 1,
    page: {
      width: 794,
      height: 1123,
      padding: { top: 48, right: 48, bottom: 48, left: 48 },
    },
    pages: [{ index: 0, regions: [{ id: 'main', blocks: [{ id: 'summary-heading', height: 30 }], overflowedBlockIds: [] }] }],
  };

  const renderer = getTemplateRenderer('classic', 1);
  const { html, css } = renderer.render(classicResume, layoutPlan);

  assert.match(html, /padding:48px 48px 48px 48px/, 'page padding must come from the measured layout plan');
  assert.match(css, /--resume-font-body: 'Georgia', Arial, sans-serif/);
  assert.match(css, /--resume-font-size: 12px/);
  assert.match(css, /--resume-line-height: 1\.4/);
  assert.match(css, /--resume-sidebar-width: 35%/);
  assert.doesNotMatch(css, /--resume-column-gap/);
});

test('Classic renderer applies page-margin overrides without a layout plan', () => {
  const classicResume = {
    ...sampleResume,
    templateId: 'classic',
    designOverrides: { pageMargin: 48 },
  };
  const renderer = getTemplateRenderer('classic', 1);
  const { html } = renderer.render(classicResume);

  assert.match(html, /padding:48px 48px 48px 48px/);
});

test('Professional renderer applies resume design overrides and layout-plan page geometry', () => {
  const professionalResume = {
    ...sampleResume,
    templateId: 'professional',
    designOverrides: {
      fontFamily: 'Arial',
      fontSize: 11,
      lineHeight: 1.35,
      sectionSpacing: 20,
      itemSpacing: 9,
      pageMargin: 72,
    },
  };
  const layoutPlan = {
    templateId: 'professional',
    templateVersion: 1,
    page: {
      width: 794,
      height: 1123,
      padding: { top: 72, right: 72, bottom: 72, left: 72 },
    },
    pages: [{ index: 0, regions: [{ id: 'main', blocks: [{ id: 'summary-heading', height: 30 }], overflowedBlockIds: [] }] }],
  };

  const renderer = getTemplateRenderer('professional', 1);
  const { html, css } = renderer.render(professionalResume, layoutPlan);

  assert.match(html, /padding:72px 72px 72px 72px/, 'page padding must come from the measured layout plan');
  assert.match(css, /\.professionalTemplate \{[\s\S]*--resume-font-body: 'Arial', Arial, sans-serif/);
  assert.match(css, /--resume-font-size: 11px/);
  assert.match(css, /--resume-line-height: 1\.35/);
});

test('Professional renderer applies page-margin overrides without a layout plan', () => {
  const professionalResume = {
    ...sampleResume,
    templateId: 'professional',
    designOverrides: { pageMargin: 48 },
  };
  const renderer = getTemplateRenderer('professional', 1);
  const { html } = renderer.render(professionalResume);

  assert.match(html, /padding:48px 48px 48px 48px/);
});

test('Client and server canonical template CSS copies stay in sync', () => {
  for (const templateId of ['classic', 'professional']) {
    const clientCss = fs.readFileSync(path.join(__dirname, '../../vite-client/src/components/resumeBuilder', `${templateId}.css`), 'utf8');
    const serverCss = fs.readFileSync(path.join(__dirname, '../templates', `${templateId}.css`), 'utf8');
    assert.equal(
      clientCss.replace(/\r?\n$/, ''),
      serverCss.replace(/\r?\n$/, ''),
      `${templateId}.css must remain byte-identical between the client and server`,
    );
  }
});
