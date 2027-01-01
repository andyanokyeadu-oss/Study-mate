// Independent check of the upgraded built-in engine (no external AI used).
// Sets a temporary DATA_DIR before loading the database.
process.env.DATA_DIR = process.env.TEST_DATA_DIR || '/tmp/sm-builtin-test';

const fs = require('node:fs');
const path = require('node:path');
const { generateLocalQuiz, buildTrueFalsePool } = require('../server/local');
const knowledge = require('../server/knowledge');
const { gradeObjective, gradeTheoryLocal } = require('../server/grade');

const MATERIALS = {
  civil: `STRUCTURAL MECHANICS AND MATERIALS
Normal stress and strain
Normal stress is the internal force per unit area that resists deformation in a structural member. Normal stress is calculated from the relation σ = F / A, where F is the axial force in newtons and A is the cross-sectional area in square metres.
Strain is the ratio of the change in length to the original length of a member. Strain is calculated as ε = ΔL / L, and it has no unit because both lengths use the same unit.
Young's modulus is the ratio of normal stress to strain in the elastic range. Young's modulus is found from E = σ / ε and is measured in pascals. A stiffer material has a larger value of Young's modulus.
Hooke's law states that the extension of a spring is directly proportional to the applied force within the elastic limit. Hooke's law is written as F = k x, where k is the spring constant in newtons per metre.
Density is the mass per unit volume of a material. Density is calculated from ρ = m / V and is used to check the self-weight of concrete and steel members.
Concrete mix design
The water-cement ratio controls the strength and durability of concrete. A lower water-cement ratio increases the compressive strength of concrete because there is less excess water and fewer voids after curing.
A concrete cube with a side of 150 mm is crushed in a compression test to determine its compressive strength. The measured crushing load is divided by the cross-sectional area of the cube.
Cement, fine aggregate, coarse aggregate and water are the main ingredients of concrete. The grading of aggregate affects the workability of fresh concrete and the strength of hardened concrete.
Surveying and levelling
Levelling is the procedure used to determine the difference in height between two points on the ground. A level instrument and a levelling staff are used in a level traverse.
The reduced level of a point is its height above a chosen datum. The height difference between two points is found by subtracting the foresight reading from the backsight reading.
In a closed traverse, the sum of the backsight and foresight readings must agree with the known height difference between the benchmark points. A closing error is the difference between the measured and known values.
Stress and strain example
A steel bar of cross-sectional area 0.02 m² carries an axial force of 2500 N. The normal stress is 125 kPa when the force is divided by the area.
Work and power
Work done by a constant force is calculated from W = F * d. Power is the rate of doing work and is calculated from P = W / t.
A test result of 45 MPa is recorded for the concrete cube. The value 45 MPa can also be written as 45 N/mm².`,

  physics: `MECHANICS AND ENERGY
Kinematics
Velocity is the rate of change of displacement with time. The first equation of motion is v = u + a t, where u is the initial velocity, a is the acceleration and t is the time.
The second equation of motion is s = u t + 0.5 a t^2, where s is the displacement. The third equation of motion is v^2 = u^2 + 2 a s and it links velocity and displacement without time.
Newton's second law states that the resultant force on a body is equal to the mass of the body multiplied by its acceleration. This law is written as F = m a.
Work, energy and power
Work done is the product of force and displacement in the direction of the force. Work is calculated using W = F d, and power is calculated using P = W / t.
Gravitational potential energy is the energy stored in a body because of its height above a reference level. It is calculated from E = m g h, where g is the acceleration due to gravity.
Kinetic energy is the energy of a moving body and is calculated from KE = 0.5 m v^2 and it depends on the square of the velocity.
Weight is the force of gravity on a mass and is given by W = m g. A mass of 10 kg has a weight of about 98.1 N when g is 9.81 m/s².
Momentum is the product of mass and velocity. Momentum is calculated from p = m v and it is conserved in a closed system.
Electricity
Ohm's law states that the voltage across a resistor is directly proportional to the current through it. Ohm's law is written as V = I R.
Electrical power is the product of voltage and current. Electrical power is calculated from P = V I, and a 12 V supply with a current of 2 A delivers 24 W.`,

  chemistry: `THERMODYNAMICS AND REACTION RATES
Heat energy
Heat energy is the energy transferred between bodies because of a temperature difference. The heat needed to raise the temperature of a body is calculated from Q = m c ΔT, where c is the specific heat capacity.
The specific heat capacity of water is 4186 J/(kg·K). A large specific heat capacity means the material needs more heat energy to increase its temperature by one kelvin.
Reaction rate
Reaction rate is the change in concentration of a reactant or product per unit time. Reaction rate increases when the concentration of a reactant increases because more particles collide per second.
A catalyst increases the rate of a reaction by providing an alternative pathway with a lower activation energy. A catalyst does not change the position of equilibrium.
Temperature affects reaction rate because a higher temperature gives more particles energy above the activation energy.
Equilibrium
Le Chatelier's principle states that a system at equilibrium shifts to oppose a change in conditions. If the pressure increases, the equilibrium shifts towards the side with fewer gas molecules.
The equilibrium constant describes the ratio of product concentrations to reactant concentrations at equilibrium. A large equilibrium constant means that the products are favoured.
Acids and bases
The pH of a solution is a measure of its hydrogen ion concentration. The pH decreases when the concentration of hydrogen ions increases. A neutral solution has a pH of 7 at 25 °C.
A titration is used to determine the concentration of an acid or a base. An indicator changes colour at the end point of the titration.
Data analysis
A sample showed an increase of 15% in yield after the catalyst was added. The initial yield was 80%.`,

  biology: `CELL BIOLOGY AND ENERGY
Photosynthesis
Photosynthesis is the process by which green plants use light energy to make glucose from carbon dioxide and water. Photosynthesis takes place in the chloroplasts and requires the green pigment chlorophyll.
The light-dependent reactions occur in the thylakoid membranes and produce ATP and NADPH. The Calvin cycle occurs in the stroma and uses ATP and NADPH to fix carbon dioxide into glucose.
The rate of photosynthesis increases when light intensity increases, until another factor becomes limiting. Carbon dioxide concentration and temperature also affect the rate because they control the enzymes of the Calvin cycle.
Respiration
Cellular respiration is the process that releases energy from glucose in the form of ATP. Aerobic respiration uses oxygen and releases carbon dioxide and water.
Glycolysis is the first stage of respiration and it occurs in the cytoplasm. Glycolysis breaks one glucose molecule into two molecules of pyruvate.
The Krebs cycle occurs in the mitochondria and produces carbon dioxide and reduced coenzymes. The electron transport chain uses oxygen as the final electron acceptor.
Enzymes
Enzymes are biological catalysts that increase the rate of reaction by lowering the activation energy. Enzymes are specific because the substrate fits into the active site.
The rate of an enzyme-controlled reaction increases with temperature until the enzyme denatures. A change in pH can also change the shape of the active site.
An experiment showed that the rate of reaction increased by 25% when the temperature rose from 20 °C to 30 °C. The mass of the product was 12 g.`,

  economics: `MICROECONOMICS AND MARKETS
Demand and supply
Demand is the quantity of a good that consumers are willing and able to buy at a given price. The law of demand states that quantity demanded decreases when price increases, other factors remaining constant.
Supply is the quantity of a good that producers are willing and able to sell at a given price. Supply increases when the price increases because higher prices increase profit.
Market equilibrium occurs where quantity demanded equals quantity supplied. A shortage occurs when the price is below the equilibrium price, and a surplus occurs when the price is above it.
Elasticity
Price elasticity of demand measures the responsiveness of quantity demanded to a change in price. Demand is elastic when the percentage change in quantity demanded is greater than the percentage change in price.
Elasticity is calculated from the percentage change in quantity demanded divided by the percentage change in price. Demand for necessities is usually inelastic because consumers still need them.
Costs and revenue
Total cost is the sum of fixed cost and variable cost. A fixed cost does not change when output changes, while a variable cost increases as output increases.
Marginal cost is the change in total cost when output increases by one unit. A firm maximises profit where marginal cost equals marginal revenue.
Inflation and policy
Inflation is a sustained increase in the general price level of goods and services. Inflation reduces the purchasing power of money and it is measured by the consumer price index.
A survey reported that the price of a product increased by 12% and the quantity demanded fell by 24%. The initial price of the product was 50.`,

  cs: `ALGORITHMS AND DATA STRUCTURES
Complexity
An algorithm is a finite sequence of steps that solves a problem. Time complexity describes how the running time of an algorithm grows as the input size increases.
Binary search is an algorithm that repeatedly halves the search range in a sorted array. Binary search has a time complexity of O(log n) because the search range halves at each step.
A linear search checks each element in order and has a time complexity of O(n). It is faster than binary search only for very small or unsorted data.
Sorting
Quick sort divides the array around a pivot element and sorts the two parts recursively. Quick sort has an average time complexity of O(n log n), but its worst case is O(n²).
Merge sort divides the array into halves, sorts each half, and merges the sorted halves. Merge sort has a guaranteed time complexity of O(n log n) and needs extra memory.
Data structures
A stack is a data structure that follows the last-in first-out rule. A queue is a data structure that follows the first-in first-out rule.
A hash table stores key-value pairs and uses a hash function to find the index of a key. A good hash function reduces collisions and gives average lookup time of O(1).
Databases
A primary key is a column that uniquely identifies each row in a table. A foreign key is a column that links a table to the primary key of another table.
Normalisation is the process of organising tables to reduce duplicate data and update errors. A transaction must be atomic, consistent, isolated and durable.
A benchmark showed that the new index reduced query time by 40%. The original query time was 250 ms.`
};

const TF_NONSENSE = [
  /\baxial (?:foresight|backsight|benchmark|traverse|datum|levelling)\b/i,
  /\binternal (?:foresight|backsight|benchmark|traverse|datum|height)\b/i,
  /\b(?:Hooke's law|Young's modulus) (?:cube|bar|beam|concrete)\b/i,
  /\b(?:concrete|force|stress|strain|cube|height|area|power|work) is written as\b/i
];

let failures = 0;
const notes = [];
function check(cond, msg) {
  if (!cond) {
    failures += 1;
    console.log('  FAIL:', msg);
  }
}

function validateQuestion(q, label) {
  check(q && typeof q.prompt === 'string' && q.prompt.length >= 8, `${label}: prompt`);
  check(['mcq', 'truefalse', 'fill', 'numerical', 'theory', 'case'].includes(q.type), `${label}: type`);
  check(Number(q.points) > 0, `${label}: points`);
  check(typeof q.explanation === 'string' && q.explanation.length >= 20, `${label}: explanation`);
  check(typeof q.concept === 'string' && q.concept.length > 0, `${label}: concept`);
  check(typeof q.source === 'string' && q.source.length > 0, `${label}: source`);
  if (q.type === 'mcq') {
    check(Array.isArray(q.options) && q.options.length >= 2, `${label}: mcq options`);
    const idx = q.options.findIndex((o) => o === q.answer);
    check(idx >= 0, `${label}: mcq answer in options`);
    check(q.answer_key === String.fromCharCode(65 + idx), `${label}: mcq answer_key`);
  } else if (q.type === 'truefalse') {
    check(q.options && q.options.join(',') === 'True,False', `${label}: tf options`);
    check(q.answer === 'True' || q.answer === 'False', `${label}: tf answer`);
    check(q.answer_key === (q.answer === 'True' ? 'A' : 'B'), `${label}: tf key`);
  } else if (q.type === 'fill') {
    check((q.prompt.match(/_____/g) || []).length === 1, `${label}: fill one blank`);
    check(typeof q.answer === 'string' && q.answer.trim().length > 0, `${label}: fill answer`);
  } else if (q.type === 'numerical') {
    const n = Number(q.answer);
    check(Number.isFinite(n), `${label}: numerical answer`);
    check(Number(q.tolerance) >= 0, `${label}: numerical tolerance`);
    check(/(Show|show|working|step|Step|calculate|Calculate|Convert|convert|determine|Determine|find|Find)/.test(q.prompt), `${label}: numerical working cue`);
  } else if (q.type === 'theory' || q.type === 'case') {
    check(Array.isArray(q.scheme) && q.scheme.length >= 2, `${label}: scheme`);
    const sum = (q.scheme || []).reduce((n, s) => n + Number(s.marks), 0);
    check(Math.abs(sum - q.points) < 1e-6, `${label}: scheme marks sum ${sum} vs ${q.points}`);
    check(typeof q.answer === 'string' && q.answer.length >= 20, `${label}: model answer`);
  }
}

function main() {
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(process.env.DATA_DIR, { recursive: true });

  const levels = ['easy', 'intermediate', 'difficult', 'expert'];
  const allQuestions = [];
  let totalTime = 0;
  let maxTime = 0;

  console.log('=== 1. Knowledge base from documents ===');
  for (const [name, text] of Object.entries(MATERIALS)) {
    const kb = knowledge.buildKnowledge(text);
    console.log(
      `${name}: subject="${kb.subject}" level="${kb.level}" topics=${kb.topics.length} terms=${kb.terms.length} defs=${kb.definitions.length} formulas=${kb.formulas.length} (${kb.formulas.map((f) => f.id).join(', ')}) principles=${kb.principles.length} applications=${kb.applications.length} examAreas=${kb.examAreas.length}`
    );
    const firstLine = text.split('\n')[0].trim();
    const headingWords = !/[a-z]/.test(firstLine) ? firstLine.match(/[A-Za-z]{4,}/g) || [] : [];
    const headingTerms = kb.terms.filter((t) => headingWords.includes(t.term));
    check(headingTerms.length === 0, `${name}: uppercase heading not a term (${headingTerms.map((t) => t.term).join(', ')})`);
    if (name === 'civil') {
      check(!kb.terms.some((t) => t.key === 'structural'), 'civil: heading word STRUCTURAL not a lower-case term');
      check(!kb.sentences.some((s) => s === 'STRUCTURAL MECHANICS AND MATERIALS'), 'civil: uppercase heading not a sentence');
      check(!kb.sentences.some((s) => s === 'Stress and strain example'), 'civil: title-style heading not a sentence');
    }
    check(kb.topics.length >= 1, `${name}: topics`);
    check(kb.terms.length >= 5, `${name}: terms`);
    check(kb.definitions.length >= 1, `${name}: definitions`);
    check(kb.examAreas.length >= 1, `${name}: exam areas`);
    if (name === 'civil') {
      check(kb.formulas.some((f) => f.id === 'stress'), 'civil: stress formula');
      check(kb.formulas.some((f) => f.id === 'youngs'), 'civil: youngs formula');
    }
    if (name === 'physics') {
      check(kb.formulas.some((f) => f.id === 'newton2'), 'physics: newton2');
      check(kb.formulas.some((f) => f.id === 'kin3'), 'physics: kin3');
    }
  }

  console.log('\n=== 2. Question generation across subjects and levels ===');
  for (const [name, text] of Object.entries(MATERIALS)) {
    for (const level of levels) {
      const counts = { mcq: 5, truefalse: 4, fill: 3, numerical: 4, theory: 4, case: 3 };
      const t0 = Date.now();
      let quiz;
      try {
        quiz = generateLocalQuiz(text, counts, level, 'standard', {});
      } catch (err) {
        check(false, `${name}/${level} generation threw: ${err.message}`);
        continue;
      }
      const dt = Date.now() - t0;
      totalTime += dt;
      maxTime = Math.max(maxTime, dt);
      const byType = {};
      for (const q of quiz.questions) byType[q.type] = (byType[q.type] || 0) + 1;
      const topics = new Set(quiz.questions.map((q) => q.__topic)).size;
      console.log(
        `${name}/${level}: ${quiz.questions.length} questions in ${dt} ms types=${JSON.stringify(byType)}`
      );
      // Requested totals should be met when the material supports the type.
      check(quiz.questions.length >= 12, `${name}/${level}: at least 12 questions (got ${quiz.questions.length})`);
      for (const t of ['mcq', 'truefalse', 'fill', 'theory', 'case']) {
        check((byType[t] || 0) >= Math.min(counts[t], 1), `${name}/${level}: has ${t}`);
      }
      check(quiz.questions.filter((q) => q.type === 'mcq').length >= 3, `${name}/${level}: mcq count`);
      const prompts = new Set();
      const concepts = new Set();
      for (let i = 0; i < quiz.questions.length; i++) {
        const q = quiz.questions[i];
        validateQuestion(q, `${name}/${level}#${i + 1}(${q.type})`);
        const pk = q.prompt.toLowerCase().replace(/\s+/g, ' ').trim();
        check(!prompts.has(pk), `${name}/${level}: duplicate prompt in quiz: ${q.prompt.slice(0, 60)}`);
        prompts.add(pk);
        const ck = String(q.concept).toLowerCase();
        check(!concepts.has(ck), `${name}/${level}: duplicate concept in quiz: ${q.concept}`);
        concepts.add(ck);
        if (q.type === 'theory' || q.type === 'case') {
          const parts = String(q.answer).split(/(?<=\.)\s+/).map((s) => s.trim()).filter(Boolean);
          const uniq = new Set(parts.map((s) => s.toLowerCase()));
          check(uniq.size === parts.length, `${name}/${level}: no repeated support sentences in model answer (${q.answer.slice(0, 60)})`);
        }
        if (q.type === 'mcq' && q.options.every((o) => String(o).trim() && !String(o).includes('=') && !/^[\d.,eE+\-]+$/.test(String(o).trim()))) {
          const cases = q.options.map((o) => /^[A-Z]/.test(String(o)));
          check(cases.every((c) => c === cases[0]), `${name}/${level}: mcq options consistent capitalization`);
        }
        allQuestions.push({ subject: name, level, q });
      }
      // Difficulty wording check (sample).
      if (level === 'expert') {
        const theory = quiz.questions.filter((q) => q.type === 'theory' || q.type === 'case');
        check(
          theory.length === 0 || theory.some((q) => /(Evaluate|Critically|Analyse|analyse|justify|evaluate|Design|design|multi-part|scenario)/.test(q.prompt)),
          `${name}/expert: higher-order wording`
        );
      }
      if (level === 'easy') {
        const theory = quiz.questions.filter((q) => q.type === 'theory');
        check(
          theory.length === 0 || theory.some((q) => /(Define|State|Explain|Name|one key fact|one or two sentences)/.test(q.prompt)),
          `${name}/easy: basic wording`
        );
      }
    }
  }
  console.log(`\nTotal questions generated and checked: ${allQuestions.length}`);
  check(allQuestions.length >= 100, `at least 100 questions (got ${allQuestions.length})`);
  const byTypeTotal = {};
  for (const { q } of allQuestions) byTypeTotal[q.type] = (byTypeTotal[q.type] || 0) + 1;
  console.log('By type:', byTypeTotal);
  const byDiffTotal = {};
  for (const { level, q } of allQuestions) byDiffTotal[level] = (byDiffTotal[level] || 0) + 1;
  console.log('By level:', byDiffTotal);
  for (const t of ['mcq', 'truefalse', 'fill', 'numerical', 'theory', 'case']) {
    check((byTypeTotal[t] || 0) >= 10, `enough ${t} questions across test set (got ${byTypeTotal[t] || 0})`);
  }
  const tfQuestions = allQuestions.filter((x) => x.q.type === 'truefalse');
  for (const { subject, level, q } of tfQuestions) {
    for (const re of TF_NONSENSE) {
      check(!re.test(q.prompt), `${subject}/${level}: nonsense TF swap (${q.prompt.slice(0, 90)})`);
    }
  }
  check(tfQuestions.some((x) => x.q.answer === 'False'), 'true/false set has false statements');
  check(tfQuestions.some((x) => x.q.answer === 'True'), 'true/false set has true statements');
  check(
    !allQuestions.some(({ q }) => /STRUCTURAL MECHANICS/.test(q.prompt) || q.answer === 'STRUCTURAL'),
    'uppercase heading never appears as a question or answer'
  );
  check(
    !allQuestions.some(({ q }) => /Stress and strain example/.test(q.prompt) || /Stress and strain example/.test(q.answer || '')),
    'title-style heading never appears as a question or answer'
  );

  console.log('\n=== 2b. True/false swap safety (direct pool check) ===');
  for (const [name, text] of Object.entries(MATERIALS)) {
    const kb = knowledge.buildKnowledge(text);
    for (const level of levels) {
      const pool = buildTrueFalsePool(kb, level);
      let bad = 0;
      const badPrompts = [];
      for (const q of pool) {
        for (const re of TF_NONSENSE) {
          if (re.test(q.prompt)) {
            bad += 1;
            badPrompts.push(q.prompt.slice(0, 110));
          }
        }
      }
      const falseCount = pool.filter((q) => q.answer === 'False').length;
      console.log(`${name}/${level}: truefalse pool=${pool.length} false=${falseCount} nonsense=${bad}${bad ? ` :: ${badPrompts.join(' || ')}` : ''}`);
      check(bad === 0, `${name}/${level}: truefalse pool has no nonsense swaps (got ${bad})`);
      check(falseCount >= 1, `${name}/${level}: truefalse pool has false statements`);
    }
  }

  console.log('\n=== 3. Cross-quiz duplicate detection ===');
  for (const [name, text] of Object.entries(MATERIALS)) {
    const counts = { mcq: 6, truefalse: 5, fill: 4, numerical: 4, theory: 4, case: 3 };
    const q1 = generateLocalQuiz(text, counts, 'difficult', 'standard', {});
    const avoid = q1.questions.map((q) => ({ prompt: q.prompt, concept: q.concept }));
    const q2 = generateLocalQuiz(text, counts, 'difficult', 'standard', { avoid });
    const p1 = new Set(q1.questions.map((q) => q.prompt.toLowerCase()));
    const c1 = new Set(q1.questions.map((q) => String(q.concept).toLowerCase()));
    const overlapPrompt = q2.questions.filter((q) => p1.has(q.prompt.toLowerCase())).length;
    const overlapConcept = q2.questions.filter((q) => c1.has(String(q.concept).toLowerCase())).length;
    const fresh = q2.questions.filter((q) => !p1.has(q.prompt.toLowerCase()) && !c1.has(String(q.concept).toLowerCase())).length;
    const freshRatio = q2.questions.length ? fresh / q2.questions.length : 0;
    const overlapConceptRatio = q2.questions.length ? overlapConcept / q2.questions.length : 0;
    console.log(
      `${name}: quiz1=${q1.questions.length} quiz2=${q2.questions.length} promptOverlap=${overlapPrompt} conceptOverlap=${overlapConcept} fresh=${Math.round(freshRatio * 100)}%`
    );
    check(q2.questions.length >= 12, `${name}: second quiz has enough questions (got ${q2.questions.length})`);
    check(overlapPrompt === 0, `${name}: no exact prompt overlap across quizzes (got ${overlapPrompt})`);
    check(freshRatio >= 0.7 || overlapConceptRatio <= 0.3, `${name}: second quiz mostly fresh (fresh ${Math.round(freshRatio * 100)}%)`);
    // Reworded check: a lightly reworded old question should not come back.
    const frame = new Set(['explain', 'describe', 'define', 'state', 'discuss', 'analyse', 'analyze', 'evaluate', 'compare', 'calculate', 'determine', 'using', 'material', 'following', 'which', 'according', 'question', 'answer', 'correct', 'statement', 'based', 'given', 'show', 'working', 'step', 'steps', 'words', 'own', 'best', 'options']);
    const toks = (s) => new Set((String(s).toLowerCase().match(/[a-z]{4,}/g) || []).filter((w) => !knowledge.STOP.has(w) && !frame.has(w)));
    const sim = (a, b) => {
      const A = toks(a);
      const B = toks(b);
      if (A.size < 3 || B.size < 3) return 0;
      let common = 0;
      for (const w of A) if (B.has(w)) common++;
      return common / (A.size + B.size - common);
    };
    const probe = q1.questions.find((q) => q.type === 'theory' || q.type === 'case') || q1.questions[0];
    const reworded = probe.prompt.replace(/from your material/gi, 'using your notes').replace(/^Explain/, 'Describe').replace(/^Define/, 'Give the meaning of');
    const q3 = generateLocalQuiz(text, { theory: 2, case: 1, mcq: 2 }, 'difficult', 'standard', { avoid: [{ prompt: reworded, concept: '' }] });
    const back = q3.questions.filter((q) => sim(q.prompt, probe.prompt) >= 0.8).length;
    console.log(`  reworded probe returned as similar question: ${back}`);
    check(back === 0, `${name}: reworded old question is rejected`);
  }

  console.log('\n=== 4. Marking accuracy (built-in marker) ===');
  // MCQ by letter and by text.
  const mcq = { type: 'mcq', options: JSON.stringify(['alpha', 'beta', 'gamma', 'delta']), answer_key: 'C', correct_answer: 'gamma', points: 1, tolerance: 0 };
  check(gradeObjective(mcq, 'C').is_correct === 1, 'mcq letter C accepted');
  check(gradeObjective(mcq, 'gamma').is_correct === 1, 'mcq text accepted');
  check(gradeObjective(mcq, 'c').is_correct === 1, 'mcq lower letter accepted');
  check(gradeObjective(mcq, 'A').is_correct === 0, 'mcq wrong letter marked wrong');
  check(gradeObjective(mcq, 'B').awarded === 0, 'mcq wrong no marks');
  // True/False.
  const tf = { type: 'truefalse', options: JSON.stringify(['True', 'False']), answer_key: 'B', correct_answer: 'False', points: 1, tolerance: 0 };
  check(gradeObjective(tf, 'False').is_correct === 1, 'tf False accepted');
  check(gradeObjective(tf, 'B').is_correct === 1, 'tf letter accepted');
  check(gradeObjective(tf, 'True').is_correct === 0, 'tf wrong marked wrong');
  // Fill.
  const fill = { type: 'fill', correct_answer: 'chlorophyll', points: 1 };
  check(gradeObjective(fill, 'Chlorophyll').is_correct === 1, 'fill case accepted');
  check(gradeObjective(fill, 'chlorophyl').is_correct === 1, 'fill small typo accepted');
  check(gradeObjective(fill, 'glucose').is_correct === 0, 'fill wrong marked wrong');
  // Numerical: rounding, percent, fraction, comma.
  const num = { type: 'numerical', correct_answer: '125000', points: 2, tolerance: 1250 };
  check(gradeObjective(num, '125000').is_correct === 1, 'numerical exact');
  check(gradeObjective(num, '125,000').is_correct === 1, 'numerical comma');
  check(gradeObjective(num, '1.25e5').is_correct === 1, 'numerical scientific');
  check(gradeObjective(num, '130000').is_correct === 0, 'numerical outside tolerance wrong');
  const frac = { type: 'numerical', correct_answer: '0.5', points: 2, tolerance: 0.005 };
  check(gradeObjective(frac, '1/2').is_correct === 1, 'numerical fraction');
  const rounded = { type: 'numerical', correct_answer: '7.389', points: 2, tolerance: 0.01 };
  check(gradeObjective(rounded, '7.39').is_correct === 1, 'numerical rounding');
  const tiny = { type: 'numerical', correct_answer: '0.000018', points: 2, tolerance: 1.8e-7 };
  check(gradeObjective(tiny, '0.000018').is_correct === 1, 'numerical tiny exact');
  check(gradeObjective(tiny, '0').is_correct === 0, 'numerical zero rejected for tiny nonzero answer');
  const small = { type: 'numerical', correct_answer: '0.6', points: 2, tolerance: 0 };
  check(gradeObjective(small, '1').is_correct === 0, 'numerical far rounding rejected');
  // Theory with marking scheme: model answer should score well.
  const theoryQ = allQuestions.find((x) => x.subject === 'civil' && x.level === 'difficult' && x.q.type === 'theory') ||
    allQuestions.find((x) => x.q.type === 'theory');
  const th = { type: 'theory', points: theoryQ.q.points, scheme: JSON.stringify(theoryQ.q.scheme), correct_answer: theoryQ.q.answer };
  const modelMark = gradeTheoryLocal(th, theoryQ.q.answer);
  console.log(`theory model answer: ${modelMark.awarded}/${th.points}`);
  check(modelMark.awarded >= th.points * 0.6, `theory model answer earns at least 60% (got ${modelMark.awarded}/${th.points})`);
  check(modelMark.feedback.includes('Marking scheme result'), 'theory feedback explains scheme result');
  const emptyMark = gradeTheoryLocal(th, 'I do not know');
  check(emptyMark.awarded === 0, `theory unrelated answer gets 0 (got ${emptyMark.awarded})`);
  const caseQ = allQuestions.find((x) => x.q.type === 'case');
  const caseMark = gradeTheoryLocal({ type: 'case', points: caseQ.q.points, scheme: JSON.stringify(caseQ.q.scheme), correct_answer: caseQ.q.answer }, caseQ.q.answer);
  console.log(`case model answer: ${caseMark.awarded}/${caseQ.q.points}`);
  check(caseMark.awarded >= caseQ.q.points * 0.6, 'case model answer earns at least 60%');

  console.log('\n=== 4b. Independent mathematical re-check of every numerical answer ===');
  const FAM = {
    N: { N: 1, kN: 1e3, MN: 1e6 },
    m: { mm: 1e-3, cm: 1e-2, m: 1, km: 1e3 },
    'm²': { 'mm²': 1e-6, 'cm²': 1e-4, 'm²': 1 },
    Pa: { Pa: 1, kPa: 1e3, MPa: 1e6, GPa: 1e9, 'N/mm²': 1e6 },
    kg: { g: 1e-3, kg: 1, t: 1e3 },
    s: { s: 1, min: 60, h: 3600 },
    'm³': { mL: 1e-6, L: 1e-3, 'm³': 1 },
    J: { J: 1, kJ: 1e3, MJ: 1e6 },
    W: { W: 1, kW: 1e3, MW: 1e6 },
    'm/s': { 'm/s': 1, 'km/h': 1 / 3.6 },
    'N·m': { 'N·m': 1, 'kN·m': 1e3 },
    'kg/m³': { 'kg/m³': 1, 'g/cm³': 1000 }
  };
  const unitFam = (u) => Object.entries(FAM).find(([, units]) => Object.prototype.hasOwnProperty.call(units, u));
  const labelToSym = { 'σ': 'sigma', 'ε': 'epsilon', 'ρ': 'rho', 'ΔT': 'deltaT', 'ΔL': 'deltaL', 'E_k': 'KE' };
  const symOf = (lab) => labelToSym[lab] || lab;
  let mathChecked = 0;
  let mathFailed = 0;
  for (const { subject, level, q } of allQuestions) {
    if (q.type !== 'numerical') continue;
    const ans = Number(q.answer);
    const tol = Number(q.tolerance) || 0;
    const ok = (expected) => {
      mathChecked++;
      if (!(Math.abs(ans - expected) <= Math.max(tol, Math.abs(expected) * 0.011) + 1e-12)) {
        mathFailed++;
        console.log(`  MATH FAIL (${subject}/${level}): expected ${expected}, got ${ans} :: ${q.prompt.slice(0, 120)}`);
      }
    };
    const p = q.prompt;
    // Unit conversions.
    let m = p.match(/Convert ([\d.]+) (\S+) to ([^\s.]+)\./);
    if (m) {
      const fam = unitFam(m[2]);
      if (!fam) {
        mathFailed++;
        console.log('  MATH FAIL: unknown unit family', m[2]);
      } else ok(Number(m[1]) * fam[1][m[2]] / fam[1][m[3]]);
      continue;
    }
    m = p.match(/given as ([\d.]+) (\S+)\. Convert it first to (\S+), then to ([^\s.]+)\./);
    if (m) {
      const fam = unitFam(m[2]);
      if (fam) ok(Number(m[1]) * fam[1][m[2]] / fam[1][m[4]]);
      else {
        mathFailed++;
        console.log('  MATH FAIL: unknown conversion', m[2]);
      }
      continue;
    }
    m = p.match(/Convert ([\d.]+) (\S+) first to (\S+), then increase the result by ([\d.]+)%, and finally convert it to ([^\s.]+)\./);
    if (m) {
      const fam = unitFam(m[2]);
      if (fam) ok((Number(m[1]) * fam[1][m[2]] / fam[1][m[5]]) * (1 + Number(m[4]) / 100));
      else {
        mathFailed++;
        console.log('  MATH FAIL: unknown conversion', m[2]);
      }
      continue;
    }
    // Percentage problems.
    m = p.match(/The value ([\d.,]+) appears in your material\. Calculate (\d+)%/);
    if (m) {
      ok(Number(m[1].replace(/,/g, '')) * Number(m[2]) / 100);
      continue;
    }
    m = p.match(/The value ([\d.,]+) in your material increases by ([\d.]+)%\. Calculate the new value/);
    if (m) {
      ok(Number(m[1].replace(/,/g, '')) * (1 + Number(m[2]) / 100));
      continue;
    }
    m = p.match(/The value ([\d.,]+) in your material first decreases by ([\d.]+)%, then the new value increases by ([\d.]+)%\. Determine the final value/);
    if (m) {
      ok(Number(m[1].replace(/,/g, '')) * (1 - Number(m[2]) / 100) * (1 + Number(m[3]) / 100));
      continue;
    }
    m = p.match(/value ([\d.,]+) in your material increases by ([\d.]+)%, and the result then decreases by ([\d.]+)%\./);
    if (m) {
      ok(Number(m[1].replace(/,/g, '')) * (1 + Number(m[2]) / 100) * (1 - Number(m[3]) / 100));
      continue;
    }
    // Formula questions: parse the given values and re-evaluate the relation.
    const kb = knowledge.buildKnowledge(MATERIALS[subject]);
    const chainM = p.match(/two relations from your material: (.+?) and (.+?)\. Given/);
    if (chainM) {
      const f1 = kb.formulas.find((x) => x.raw === chainM[1]);
      const f2 = kb.formulas.find((x) => x.raw === chainM[2]);
      if (!f1 || !f2) continue;
      const env = {};
      const pairRe = /([^\s,=]+) = ([\d.]+)/g;
      let pm;
      while ((pm = pairRe.exec(p))) env[symOf(pm[1])] = Number(pm[2]);
      const mid = knowledge.evalAst(f1.rhsAst, env);
      env[f1.lhsVar] = mid;
      const targetMatch = p.match(/determine ([^\s.]+)/);
      const targetSym = targetMatch ? symOf(targetMatch[1]) : '';
      const full = { ...env, [targetSym]: ans };
      const lhs = knowledge.evalAst(f2.lhsAst, full);
      const rhs = knowledge.evalAst(f2.rhsAst, full);
      const lhs1 = knowledge.evalAst(f1.lhsAst, full);
      const rhs1 = knowledge.evalAst(f1.rhsAst, full);
      mathChecked++;
      if (!(Math.abs(lhs - rhs) <= Math.max(1e-6, Math.abs(lhs) * 0.02) && Math.abs(lhs1 - rhs1) <= Math.max(1e-6, Math.abs(lhs1) * 0.02))) {
        mathFailed++;
        console.log(`  MATH FAIL chain (${subject}/${level}): ${q.prompt.slice(0, 120)}`);
      }
      continue;
    }
    const f = kb.formulas.find((x) => p.includes(x.raw));
    if (!f) continue;
    const pairRe = /([^\s,=]+) = ([\d.]+)/g;
    const env = {};
    let pm;
    while ((pm = pairRe.exec(p))) env[symOf(pm[1])] = Number(pm[2]);
    // A measurement that the question asks the student to convert first.
    const cu = p.match(/convert ([^\s]+) to (\S+) first/i);
    if (cu) {
      const label = cu[1];
      const targetUnit = cu[2];
      const numM = p.match(new RegExp(`${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} = ([\\d.]+) (\\S+?)[,\\.]`));
      const fam = unitFam(targetUnit);
      if (numM && fam && fam[1][numM[2]] !== undefined) env[symOf(label)] = Number(numM[1]) * (fam[1][numM[2]] / fam[1][targetUnit]);
    }
    if (p.startsWith('Using the formula') || p.includes('Calculate ')) {
      // Direct calculation: evaluate the right side.
      const need = f.inputs.every((v) => Number.isFinite(env[v]));
      if (need) ok(knowledge.evalAst(f.rhsAst, env));
    } else {
      // Rearranged or chain: the given values plus the answer must satisfy the relation.
      const targetMatch = p.match(/determine ([^\s.]+)/);
      const targetSym = targetMatch ? symOf(targetMatch[1]) : '';
      if (targetSym && f.vars.includes(targetSym)) {
        const full = { ...env, [targetSym]: ans };
        const lhs = knowledge.evalAst(f.lhsAst, full);
        const rhs = knowledge.evalAst(f.rhsAst, full);
        mathChecked++;
        if (!(Math.abs(lhs - rhs) <= Math.max(1e-6, Math.abs(lhs) * 0.02))) {
          mathFailed++;
          console.log(`  MATH FAIL (${subject}/${level}): relation not satisfied ${f.raw} :: ${q.prompt.slice(0, 120)}`);
        }
      }
    }
  }
  console.log(`Numerical answers re-checked independently: ${mathChecked}; failures: ${mathFailed}`);
  check(mathChecked >= 60, `at least 60 numerical answers re-checked (got ${mathChecked})`);
  check(mathFailed === 0, `no mathematical errors (got ${mathFailed})`);

  console.log('\n=== 4c. Persistent knowledge base and question bank ===');
  const { db } = require('../server/db');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)').run('KB Test', 'kb@example.com', 'x', now);
  const uid = Number(db.prepare('SELECT id FROM users WHERE email = ?').get('kb@example.com').id);
  db.prepare("INSERT INTO materials (user_id, title, original_name, stored_name, text, char_count, created_at) VALUES (?, 'Civil', 'civil.txt', 'civil.txt', ?, ?, ?)").run(
    uid,
    MATERIALS.civil,
    MATERIALS.civil.length,
    now
  );
  const mid = Number(db.prepare('SELECT id FROM materials WHERE user_id = ?').get(uid).id);
  const kb1 = knowledge.getKnowledge(mid, MATERIALS.civil, uid);
  const kb2 = knowledge.getKnowledge(mid, MATERIALS.civil, uid);
  const cachedRow = db.prepare('SELECT fingerprint FROM material_knowledge WHERE material_id = ?').get(mid);
  check(!!cachedRow && cachedRow.fingerprint === knowledge.fingerprint(MATERIALS.civil), 'knowledge base is stored with content fingerprint');
  check(kb1.formulas.length === kb2.formulas.length && kb2.topics.length === kb1.topics.length, 'cached knowledge base is reused');
  const qz = generateLocalQuiz(MATERIALS.civil, { mcq: 3, theory: 2, case: 1, numerical: 2 }, 'expert', 'standard', { materialInfo: { ...kb2, knowledge: kb2 } });
  const bankRows = db.prepare('SELECT COUNT(*) AS n FROM question_bank WHERE material_id = ?').get(mid).n;
  check(bankRows === qz.questions.length, `question bank stores generated questions (got ${bankRows}, expected ${qz.questions.length})`);
  // History path: save a quiz and its questions, then check getHistory and the avoid logic.
  db.prepare("INSERT INTO quizzes (user_id, material_id, title, difficulty, created_at) VALUES (?, ?, 'T', 'expert', ?)").run(uid, mid, now);
  const qid = Number(db.prepare('SELECT id FROM quizzes WHERE user_id = ?').get(uid).id);
  const insQ = db.prepare('INSERT INTO questions (quiz_id, idx, type, prompt, answer, concept) VALUES (?, ?, ?, ?, ?, ?)');
  qz.questions.forEach((q, i) => insQ.run(qid, i, q.type, q.prompt, String(q.answer), q.concept));
  const hist = knowledge.getHistory(mid, uid);
  check(hist.length === qz.questions.length, `history records tested questions (got ${hist.length})`);
  const next = generateLocalQuiz(MATERIALS.civil, { mcq: 3, theory: 2, case: 1, numerical: 2 }, 'expert', 'standard', { knowledge: kb2 });
  const oldKeys = new Set(qz.questions.map((q) => q.prompt.toLowerCase()));
  const repeated = next.questions.filter((q) => oldKeys.has(q.prompt.toLowerCase())).length;
  console.log(`questions after history-aware quiz: ${next.questions.length}; repeated prompts: ${repeated}`);
  check(repeated === 0, `history prevents repeated prompts in a fresh session (got ${repeated})`);

  console.log('\n=== 5. Performance ===');
  console.log(`Total generation time for 24 quizzes: ${totalTime} ms; slowest quiz: ${maxTime} ms`);
  check(maxTime < 3000, `slowest quiz under 3 s (got ${maxTime} ms)`);

  console.log('\n=== 6. Sample questions by level (civil) ===');
  for (const level of levels) {
    const sample = allQuestions.filter((x) => x.subject === 'civil' && x.level === level);
    console.log(`\n--- civil / ${level} ---`);
    for (const type of ['numerical', 'theory', 'case']) {
      const s = sample.find((x) => x.q.type === type);
      if (s) console.log(`[${type}] ${s.q.prompt.slice(0, 240)}`);
    }
  }

  console.log('\n=== 7. Independent operation ===');
  console.log('No AI provider or API key was used by this test. All questions came from the built-in engine.');
  check(!process.env.OPENAI_API_KEY, 'no AI key required');

  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
