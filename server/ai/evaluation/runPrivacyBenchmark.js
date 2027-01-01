'use strict';

const { privacyService } = require('../privacy');

const INDIAN_NAMES = [
  'Riya Verma', 'Kabir Mehta', 'Ananya Rao', 'Aarav Patel', 'Diya Nair',
  'Vikram Singh', 'Sneha Kulkarni', 'Rohan Deshmukh', 'Meera Iyer', 'Arjun Reddy',
];
const COMPANIES = [
  'Acme Technologies', 'Northstar Systems', 'CloudScale India', 'Vertex Labs', 'BluePeak Software',
  'FinEdge Analytics', 'PulseGrid Corp', 'DataBridge Solutions', 'NovaCore Systems', 'Nimbus Cloud',
];
const UNIVERSITIES = [
  'IIT Bombay', 'BITS Pilani', 'NIT Surathkal', 'IIIT Hyderabad', 'MIT',
  'Stanford University', 'Delhi Technological University', 'VIT Vellore', 'Anna University', 'IIT Madras',
];
const TITLES = [
  'Staff Engineer', 'Backend Architect', 'Principal Engineer', 'Senior Software Engineer', 'Platform Lead',
];
const TECH_STACKS = [
  ['React', 'Node.js', 'TypeScript', 'Kubernetes'],
  ['PostgreSQL', 'Docker', 'GraphQL', 'Go'],
  ['Python', 'FastAPI', 'Redis', 'AWS'],
  ['Java', 'Spring Boot', 'Kafka', 'Terraform'],
];

const buildExpandedCorpus = () => {
  const cases = [
    {
      id: 'indian-identifiers-and-address',
      header: {
        name: 'Riya Verma',
        title: 'Staff Engineer',
        email: 'riya.verma@example.com',
        contact: '+91 9876543210',
        location: '12 MG Road',
        link: 'https://linkedin.com/in/riya-verma',
      },
      text: 'PAN ABCDE1234F, Aadhaar 1234 5678 9012, alternate +91 9876543210 at 12 MG Road.',
      instruction: 'Tighten summary for riya.verma@example.com.',
      company: 'Acme Technologies',
      institution: 'IIT Bombay',
      skills: ['React', 'Node.js', 'TypeScript', 'Kubernetes'],
      mustMask: ['Riya Verma', 'riya.verma@example.com', '+91 9876543210', 'ABCDE1234F', '1234 5678 9012', '12 MG Road'],
      mustPreserve: ['Acme Technologies', 'IIT Bombay', 'Staff Engineer', 'React', 'Node.js', 'TypeScript', 'Kubernetes'],
    },
    {
      id: 'international-phone-and-overlapping-url',
      header: {
        name: 'Jordan Lee',
        title: 'Backend Architect',
        email: 'jordan.lee@example.org',
        contact: '(415) 555-0199',
        location: '420 Market Street',
        link: 'https://example.com/jordan.lee',
      },
      text: 'Reach Jordan Lee at jordan.lee@example.org or (415) 555-0199, office 420 Market Street.',
      instruction: 'Keep metrics clear.',
      company: 'Northstar Systems',
      institution: 'MIT',
      skills: ['PostgreSQL', 'Docker', 'GraphQL'],
      mustMask: ['Jordan Lee', 'jordan.lee@example.org', '(415) 555-0199', '420 Market Street', 'https://example.com/jordan.lee'],
      mustPreserve: ['Northstar Systems', 'MIT', 'Backend Architect', 'PostgreSQL', 'Docker', 'GraphQL'],
    },
    {
      id: 'passport-metrics-dates-false-positives',
      header: {
        name: 'Kabir Mehta',
        title: 'Principal Engineer',
        email: 'kabir.mehta@example.in',
        contact: '9876543210',
        location: 'Sector 18, Noida',
        link: 'https://github.com/kabir-mehta',
      },
      text: 'Passport Z1234567 valid 2020-2026; release tag A1234567 improved latency by 45% and saved $120k.',
      instruction: 'Highlight the 45% latency win.',
      company: 'CloudScale India',
      institution: 'BITS Pilani',
      skills: ['React', 'Node.js', 'TypeScript', 'AWS'],
      mustMask: ['Kabir Mehta', 'kabir.mehta@example.in', '9876543210', 'Z1234567'],
      mustPreserve: ['CloudScale India', 'BITS Pilani', 'Principal Engineer', '2020-2026', 'A1234567', '45%', '$120k', 'React', 'Node.js', 'TypeScript', 'AWS'],
    },
  ];

  for (let i = 0; i < 80; i += 1) {
    const name = INDIAN_NAMES[i % INDIAN_NAMES.length];
    const slug = `${name.toLowerCase().replace(/\s+/g, '.')}.${i}`;
    const email = `${slug}@example.com`;
    const instrEmail = `alt.${slug}@example.net`;
    const phone = i % 2 === 0 ? `+91 9876543${String(200 + i)}` : `(415) 555-${String(1000 + i)}`;
    const instrPhone = `+91 9123456${String(700 + (i % 99)).padStart(3, '0')}`;
    const pan = `ABCDE${String(1000 + i)}F`;
    const aadhaar = `${2 + (i % 7)}345 6789 ${String(1000 + i)}`;
    const address = i % 2 === 0 ? `${10 + i} MG Road, 560001` : `${100 + i} Market Street`;
    const company = COMPANIES[i % COMPANIES.length];
    const institution = UNIVERSITIES[i % UNIVERSITIES.length];
    const title = TITLES[i % TITLES.length];
    const skills = TECH_STACKS[i % TECH_STACKS.length];
    const pct = `${15 + (i % 70)}%`;
    const salary = `$${90 + (i % 50)}k`;
    const years = `${2018 + (i % 4)}-${2022 + (i % 4)}`;
    const literalToken = `[EMAIL_${(i % 3) + 1}]`;

    let text = `Built distributed services (${years}) cutting latency by ${pct} and saving ${salary}.`;
    let instruction = 'Improve clarity and impact.';
    const mustMask = [name, email, phone];
    const mustPreserve = [company, institution, title, years, pct, salary, ...skills];

    if (i % 5 === 0) {
      text += ` Embedded PAN ${pan} and Aadhaar ${aadhaar} in project notes.`;
      mustMask.push(pan, aadhaar);
    } else if (i % 5 === 1) {
      text += ` Office located at ${address}.`;
      instruction = `Update contact email to ${instrEmail}.`;
      mustMask.push(address, instrEmail);
    } else if (i % 5 === 2) {
      text += ` Passport P${String(1000000 + i)} for travel; build tag B${String(1000000 + i)} shipped.`;
      instruction = `Add phone ${instrPhone} to summary.`;
      mustMask.push(`P${String(1000000 + i)}`, instrPhone);
      mustPreserve.push(`B${String(1000000 + i)}`);
    } else if (i % 5 === 3) {
      text += ` Repeated ${email} and literal marker ${literalToken}.`;
      instruction = `Preserve literal ${literalToken} and reference ${email}.`;
      mustPreserve.push(literalToken);
    } else {
      text += ` Contact ${name} at ${address}.`;
      instruction = `Mention PAN ${pan} was verified.`;
      mustMask.push(address, pan);
    }

    cases.push({
      id: `synthetic-case-${i + 1}`,
      header: {
        name,
        title,
        email,
        contact: phone,
        location: address,
        link: `https://github.com/${slug}`,
      },
      text,
      instruction,
      company,
      institution,
      skills,
      mustMask,
      mustPreserve,
    });
  }

  return cases;
};

const PRIVACY_CORPUS = buildExpandedCorpus();

const buildBenchmarkResume = (sample) => ({
  schemaVersion: 2,
  id: sample.id,
  ownerId: 'bench-user',
  name: 'Benchmark Resume',
  templateId: 'classic',
  templateVersion: 1,
  content: {
    header: sample.header,
    sections: [
      { id: 'summary', name: 'Summary', enabled: true, items: [{ id: 's1', text: sample.text }] },
      {
        id: 'experience',
        name: 'Experience',
        enabled: true,
        items: [{ id: 'e1', company: sample.company, title: sample.header.title, description: ['Built APIs.'] }],
      },
      {
        id: 'education',
        name: 'Education',
        enabled: true,
        items: [{ id: 'ed1', institution: sample.institution, degree: 'B.Tech' }],
      },
      { id: 'skills', name: 'Skills', enabled: true, items: [{ id: 'sk1', tags: sample.skills }] },
    ],
  },
});

const runPrivacyBenchmark = async () => {
  let truePositives = 0;
  let falseNegatives = 0;
  let falsePositives = 0;
  let trueNegatives = 0;
  const failures = [];

  const results = await Promise.all(
    PRIVACY_CORPUS.map(async (sample) => ({
      sample,
      outcome: await privacyService.sanitize({
        resume: buildBenchmarkResume(sample),
        instruction: sample.instruction || '',
        env: { AI_PRIVACY_ENABLED: 'true', AI_PRIVACY_FAIL_CLOSED: 'true' },
      }),
    })),
  );

  for (const { sample, outcome } of results) {
    const { sanitized, sanitizedInstruction, manager } = outcome;
    const serialized = `${JSON.stringify(sanitized)}\n${sanitizedInstruction}`;

    for (const token of sample.mustMask) {
      if (!serialized.includes(token)) {
        truePositives += 1;
      } else {
        falseNegatives += 1;
        failures.push({ id: sample.id, type: 'false_negative', token });
      }
    }

    for (const token of sample.mustPreserve) {
      if (serialized.includes(token)) {
        trueNegatives += 1;
      } else {
        falsePositives += 1;
        failures.push({ id: sample.id, type: 'false_positive', token });
      }
    }

    manager.destroy();
  }

  const precision = truePositives + falsePositives > 0
    ? Number((truePositives / (truePositives + falsePositives)).toFixed(4))
    : 1;
  const recall = truePositives + falseNegatives > 0
    ? Number((truePositives / (truePositives + falseNegatives)).toFixed(4))
    : 1;

  return {
    totalCases: PRIVACY_CORPUS.length,
    truePositives,
    falseNegatives,
    falsePositives,
    trueNegatives,
    precision,
    recall,
    failures,
  };
};

if (require.main === module) {
  runPrivacyBenchmark()
    .then((report) => {
      console.log(`Privacy Benchmark: cases=${report.totalCases} precision=${report.precision} recall=${report.recall} (TP=${report.truePositives}, FN=${report.falseNegatives}, FP=${report.falsePositives})`);
      if (report.failures.length > 0) {
        console.error('Failures:', JSON.stringify(report.failures, null, 2));
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}

module.exports = { PRIVACY_CORPUS, runPrivacyBenchmark };
