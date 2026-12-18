// Who the product is for. Read by the qualification prompt and by the scoring
// code, so changing a weight or a threshold here changes both.
//
// Larkspur AI is made up for this example. Swap in your own company, product
// and profile; nothing else in the code depends on what they say.

export const idealCustomerProfile = {
  company: "Larkspur AI",

  product:
    "Larkspur AI, an API that turns recorded sales and support calls into structured notes, summaries and action items, for software teams to build into their own products.",

  industries: [
    "Software",
    "SaaS",
    "Sales and revenue software",
    "Customer support and success software",
    "Recruiting and HR software",
  ],

  employeeRange: { min: 20, max: 500 },

  roles: [
    "Founders and co-founders",
    "CTOs and other engineering executives",
    "Engineering managers and directors",
    "Product managers who own call, meeting or conversation features",
    "Backend and full-stack developers who build transcription, notes or CRM integrations",
  ],

  needs: [
    "Call or meeting notes inside their own product",
    "Transcribing and summarising customer conversations",
    "Action items and follow-ups pushed to a CRM or ticketing system",
    "Replacing a transcription or summarisation pipeline they built themselves",
    "Conversation data for coaching, quality review or analytics features",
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
