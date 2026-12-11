/** The library, in catalog order. One file per template; see ../README.md. */
import type { AnyTemplate } from "../kit.js";
import titleHero from "./title-hero.js";
import titleImage from "./title-image.js";
import sectionBreak from "./section-break.js";
import agenda from "./agenda.js";
import bigStatement from "./big-statement.js";
import question from "./question.js";
import claimEvidence from "./claim-evidence.js";
import mythFact from "./myth-fact.js";
import quote from "./quote.js";
import team from "./team.js";
import kpiHero from "./kpi-hero.js";
import kpiStrip from "./kpi-strip.js";
import voteResult from "./vote-result.js";
import bars from "./bars.js";
import barChart from "./bar-chart.js";
import lineChart from "./line-chart.js";
import trend from "./trend.js";
import process from "./process.js";
import processSteps from "./process-steps.js";
import timeline from "./timeline.js";
import milestones from "./milestones.js";
import roadmap from "./roadmap.js";
import beforeAfter from "./before-after.js";
import optionsTable from "./options-table.js";
import matrix2x2 from "./matrix-2x2.js";
import stanceSpectrum from "./stance-spectrum.js";
import funnel from "./funnel.js";
import imageClaim from "./image-claim.js";
import imageSplit from "./image-split.js";
import screenshotCallouts from "./screenshot-callouts.js";
import codeWalkthrough from "./code-walkthrough.js";
import codeDiff from "./code-diff.js";
import apiExchange from "./api-exchange.js";
import terminal from "./terminal.js";
import closingCta from "./closing-cta.js";
import nextSteps from "./next-steps.js";

export const LIBRARY: AnyTemplate[] = [
  titleHero,
  titleImage,
  sectionBreak,
  agenda,
  bigStatement,
  question,
  claimEvidence,
  mythFact,
  quote,
  team,
  kpiHero,
  kpiStrip,
  voteResult,
  bars,
  barChart,
  lineChart,
  trend,
  process,
  processSteps,
  timeline,
  milestones,
  roadmap,
  beforeAfter,
  optionsTable,
  matrix2x2,
  stanceSpectrum,
  funnel,
  imageClaim,
  imageSplit,
  screenshotCallouts,
  codeWalkthrough,
  codeDiff,
  apiExchange,
  terminal,
  closingCta,
  nextSteps,
] as unknown as AnyTemplate[];
