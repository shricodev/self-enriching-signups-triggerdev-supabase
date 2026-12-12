// Who the product is for. Read by the qualification prompt and by the scoring
// code, so changing a weight or a threshold here changes both.

export const idealCustomerProfile = {
  product:
    "A B2B developer tool for workflow orchestration, background processing, engineering automation and reliable infrastructure.",

  industries: ["Software", "Technology", "SaaS", "Developer tools", "Internet and cloud services"],

  employeeRange: { min: 20, max: 500 },

  roles: [
    "Founders and co-founders",
    "CTOs and other engineering executives",
    "Engineering managers and directors",
    "Platform, infrastructure and DevOps engineers",
    "Backend and full-stack developers who own background or async work",
  ],

  needs: [
    "Background jobs and queues",
    "Workflow orchestration and long-running tasks",
    "Scheduled or event-driven automation",
    "Reliability of asynchronous or distributed systems",
    "AI agent or data pipeline execution",
  ],

  // Must add up to 1.
  weights: {
    industry: 0.35,
    companySize: 0.2,
    role: 0.2,
    productNeed: 0.25,
  },

  thresholds: {
    // below this a scored lead is cold
    warm: 50,
    // share of the weights that must be backed by evidence before a score is shown at all
    minCoverage: 0.6,
    // and before a lead may be called hot
    hotMinCoverage: 0.8,
  },
} as const;

export type CriterionKey = keyof typeof idealCustomerProfile.weights;

export const criterionKeys = Object.keys(idealCustomerProfile.weights) as CriterionKey[];

export const criterionLabels: Record<CriterionKey, string> = {
  industry: "Industry relevance",
  companySize: "Company size fit",
  role: "Professional role relevance",
  productNeed: "Product need",
};
