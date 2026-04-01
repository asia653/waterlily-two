Background
Long-term care (LTC) insurance policies have complex benefit structures. Given policy documents, you need to model their terms programmatically so that we can project how coverage plays out against a client’s projected care needs over time.

A financial advisor has a client considering two different LTC insurance policies. They need to understand how each policy performs against the client’s projected care needs and which one makes more sense for this client’s situation.

You Will Receive
Two policy illustration documents (attached) — these are different product types with different mechanics, which will be apparent when you read them

A set of client projection inputs (below)

Client Profile

Current age

55

Predicted care start age

82

Predicted care duration

3.8 years

Annual healthcare cost inflation

5.4%

Current ADL count

0 (not yet receiving assistance)

Projected Care Trajectory

Phase

Duration

Care Environment

Monthly Cost

Early Care

16 months

Home care

$1998

Moderate Care

14 months

Assisted living

$7,451

Full Care

16 months

Nursing home

$10,889

Instructions

1.  Read both policy illustration documents and extract the terms that affect coverage. Real policy documents contain information in various formats — tables, narrative text, footnotes, and schedules. Part of the challenge is identifying what matters.

2.  Design a data model that represents the benefit structures of both policies. The two products have different mechanics — your model needs to support both and be extensible to other common policy types. It doesn’t need to be perfectly general, but it should reflect thoughtful design.

3.  Write calculation logic that takes your policy data model and the client projection inputs and produces:

Projected coverage: For each policy, how much of the client’s care costs would be covered vs. paid out-of-pocket, and when (if ever) benefits run out.

ROI analysis: A return-on-investment comparison that would be useful to an advisor or consumer deciding between these two policies. What you include is up to you — use your judgment about what metrics matter when evaluating an insurance product as a financial decision.

Policy comparison: Surface the tradeoffs between the two policies. Identify scenarios or conditions where one policy would be more favorable than the other. An advisor should be able to look at your output and explain to their client why one option might be better for their situation.

Note: Getting accurate coverage numbers requires tracking several intermediate values through the calculation. These intermediate calculations will naturally be part of your data model. We’re not prescribing which ones — figuring out what you need to track is part of the exercise.

4.  You may use any programming language. TypeScript is preferred but not required. You may use AI tools — just as you would on the job.

What We’re Evaluating

Area

What we're looking for

Comprehension

Did you correctly extract and interpret the policy terms from the illustration documents, including nuances in the fine print?

Data Model Design

Does your model support both policy types? Is it reasonably extensible to other common policy types?

Calculation Accuracy

Are the coverage projections defensible? There is more than one reasonable answer, but there are definitely wrong answers. We’re looking for sound reasoning and clearly stated assumptions.

Analytical Judgment

Does your comparison surface insights that would actually help someone make a decision? Did you identify meaningful tradeoffs between the two products?

Autonomy

Did you identify edge cases, ambiguities, or assumptions on your own and document them?

Deliverable
Submit:

Source code (GitHub repository or zip file)

A 5–10 minute Loom recording walking through:

How you interpreted the two policy documents and any ambiguities you encountered

Your data model design decisions

A walkthrough of the coverage calculations with sample output

Your comparison: which policy is better for this client, and under what conditions might the answer change?
