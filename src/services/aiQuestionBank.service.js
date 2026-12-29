import mongoose from "mongoose";
import { randomUUID } from "crypto";
import { ApiError } from "../utils/ApiError.js";
import AiQuestion from "../models/AiQuestion.js";
import aiQuestionBankRepository from "../repository/aiQuestionBank.repository.js";
import categoryRepository from "../repository/category.repository.js";
import Category from "../models/Category.js";
import { assertAiBankNotInUse } from "../utils/aiBankUsageGuard.js";
import { dedupePaperQuestionsByStem } from "../utils/paperQuestionDedupe.js";
import {
  logConfirmedQuestionsToFile,
  resolveMultiSubjectTopic,
} from "./confirmedQuestionsLogger.service.js";
import { normalizeCategoryIds } from "../utils/normalizeCategoryIds.js";
import {
  AI_PAPER_IMAGE_FOLDER,
  MAX_AI_IMAGES_PER_TARGET,
  normalizeAiOptions,
  optionImageFields,
  preserveOptionImages,
  questionImageFields,
  readImageList,
  toImageList,
} from "../utils/aiQuestionImages.js";
import {
  deleteFileFromCloudinary,
  uploadImageToCloudinary,
} from "../utils/s3Upload.js";

const text = (value) => (value == null ? "" : String(value).trim());

const tagFieldsFrom = (q = {}, fallback = {}) => {
  const ownTags = q.chapterId != null || q.subtopic != null;
  const source = ownTags ? {} : fallback;
  return {
    chapterId: text(q.chapterId || source.chapterId),
    subtopic: text(q.subtopic ?? source.subtopic),
  };
};

const passageImagesFrom = (q = {}) =>
  toImageList(q.passageImageUrls).slice(0, MAX_AI_IMAGES_PER_TARGET);

const getSectionIndexByCount = (sectionConfigs = [], questionIndex = 0) => {
  let cursor = 0;
  for (let i = 0; i < sectionConfigs.length; i++) {
    const count = Number(sectionConfigs[i]?.count || 0);
    if (questionIndex < cursor + count) return i;
    cursor += count;
  }
  return null;
};

const validateQuestionOptions = (questionType, options) => {
  if (
    (questionType === "single" || questionType === "multiple") &&
    options
  ) {
    const correctOptions = options.filter((opt) => opt.isCorrect);
    if (correctOptions.length === 0) {
      throw new ApiError(400, "At least one option must be marked as correct");
    }
    if (questionType === "single" && correctOptions.length > 1) {
      throw new ApiError(
        400,
        "Single choice questions must have exactly one correct answer"
      );
    }
  }
};

const validateConnectedQuestions = (connectedQuestions = []) => {
  if (!Array.isArray(connectedQuestions) || connectedQuestions.length === 0) {
    throw new ApiError(
      400,
      "Connected questions must include at least one sub-question"
    );
  }
  connectedQuestions.forEach((sub, index) => {
    validateQuestionOptions(sub.questionType, sub.options);
    if (!String(sub.explanation ?? "").trim()) {
      throw new ApiError(
        400,
        `connectedQuestions[${index}] explanation is required`
      );
    }
    if (sub.questionType === "true_false" && sub.correctAnswer === undefined) {
      throw new ApiError(
        400,
        `connectedQuestions[${index}] correctAnswer is required for true_false`
      );
    }
  });
};

const normalizeSubQuestionScoring = (sub = {}) => ({
  marks: sub.marks ?? 1,
  negativeMarks: sub.negativeMarks ?? 0,
});

const getConnectedTotals = (subs = []) =>
  subs.reduce(
    (acc, sub) => {
      const { marks, negativeMarks } = normalizeSubQuestionScoring(sub);
      return {
        marks: acc.marks + marks,
        negativeMarks: acc.negativeMarks + negativeMarks,
      };
    },
    { marks: 0, negativeMarks: 0 }
  );

const resolveQuestionNegativeMarks = (
  q,
  questionIndex,
  { useSectionWise, sections, bankNegativeMarks }
) => {
  if (Number(q?.negativeMarks) > 0) {
    return Number(q.negativeMarks);
  }
  if (useSectionWise) {
    const sectionIndex = getSectionIndexByCount(sections, questionIndex);
    const sectionValue = sections[sectionIndex]?.negativeMarks;
    return Number(sectionValue) >= 0 ? Number(sectionValue) : 1;
  }
  return Number(bankNegativeMarks) >= 0 ? Number(bankNegativeMarks) : 1;
};

const applyNegativeMarksToConnectedSubs = (subs, fallbackNegativeMarks) =>
  (subs || []).map((sub) => ({
    ...sub,
    negativeMarks:
      Number(sub?.negativeMarks) > 0
        ? Number(sub.negativeMarks)
        : fallbackNegativeMarks,
  }));

const validateQuestionInput = (q, i) => {
  if (q.questionType === "connected") {
    const subs = q.subQuestions ?? q.connectedQuestions ?? [];
    validateConnectedQuestions(subs);
    const reading =
      (q.paragraph && String(q.paragraph).trim()) ||
      (q.passage && String(q.passage).trim()) ||
      "";
    if (!reading) {
      throw new ApiError(
        400,
        `Question ${i + 1}: paragraph is required for connected questions`
      );
    }
    return;
  }

  validateQuestionOptions(q.questionType, q.options);
  if (q.questionType === "integer") {
    if (q.correctAnswer === undefined || q.correctAnswer === null || String(q.correctAnswer).trim() === "") {
      throw new ApiError(
        400,
        `Question ${i + 1}: numerical questions require a correct answer`
      );
    }
  }
  if (!String(q.explanation || "").trim()) {
    throw new ApiError(400, `Question ${i + 1}: explanation is required`);
  }
};

/**
 * Best-effort: mirror a saved bank's questions to temp/confirmed-questions/*.txt
 * (same human-readable format as the AI-suggestion "log to file" action), so
 * every saved paper has a response .txt regardless of which UI path built it.
 * Never throws — logging must not break a successful save.
 */
const logSavedBankQuestions = async ({
  topic,
  bankName,
  useSectionWise,
  sections,
  questions,
  subjects = [],
}) => {
  if (!topic || !Array.isArray(questions) || !questions.length) return;
  // Connected questions carry the passage under `paragraph`; the logger reads `passage`.
  const normalize = (q) =>
    q?.questionType === "connected"
      ? { ...q, passage: q.passage ?? q.paragraph ?? "" }
      : q;

  if (useSectionWise && Array.isArray(sections) && sections.length) {
    const bySection = new Map();
    questions.forEach((q, i) => {
      const idx = getSectionIndexByCount(sections, i);
      if (!bySection.has(idx)) bySection.set(idx, []);
      bySection.get(idx).push(normalize(q));
    });
    for (const [idx, qs] of bySection) {
      await logConfirmedQuestionsToFile({
        topic,
        subjects,
        bankName,
        sectionName: idx != null ? sections[idx]?.name || "" : "",
        sectionIndex: idx,
        questions: qs,
      });
    }
  } else {
    await logConfirmedQuestionsToFile({
      topic,
      subjects,
      bankName,
      questions: questions.map(normalize),
    });
  }
};

export const createAiQuestionBankWithQuestions = async (data, createdBy) => {
  let categoryIds = normalizeCategoryIds(data.categories || []);
  if (!categoryIds.length && (data.categories || []).length) {
    throw new ApiError(400, "Invalid category selection");
  }

  const rawQuestions = Array.isArray(data.questions) ? data.questions : [];
  const questionsInput = dedupePaperQuestionsByStem(rawQuestions);
  const droppedDupes = rawQuestions.length - questionsInput.length;
  if (droppedDupes > 0) {
    console.warn(
      `[ai-question-bank] dropped ${droppedDupes} duplicate stem(s) before save`
    );
  }

  const distinctSubjects = [...new Set([
    ...(Array.isArray(data.subjects) ? data.subjects : []),
    ...questionsInput.map(q => q?.subject).filter(Boolean)
  ])];
  let bankName = String(data.name || "").trim();
  let generationTopic = data.generationTopic ? String(data.generationTopic).trim() : null;
  if (distinctSubjects.length > 1) {
    if (generationTopic) {
      generationTopic = resolveMultiSubjectTopic(generationTopic, distinctSubjects, questionsInput);
    }
    if (bankName) {
      const [base, suffix] = bankName.split(/\s*·\s*/);
      const updatedBase = resolveMultiSubjectTopic(base, distinctSubjects, questionsInput);
      bankName = suffix ? `${updatedBase} · ${suffix}` : updatedBase;
    }
  }
  if (!bankName) throw new ApiError(400, "Bank name is required");

  // Strictly for AI-powered paper creation: resolve exam folder categories to the final leaf taxonomy node
  if (categoryIds.length > 0) {
    const isMulti =
      distinctSubjects.length > 1 ||
      /\ball\s+subjects\b/i.test(`${bankName} ${generationTopic}`);
    const resolvedIds = [];
    for (const catId of categoryIds) {
      const children = await Category.find({ parent: catId })
        .select("_id name")
        .lean();
      if (children.length > 0) {
        if (isMulti) {
          const mockLeaf = children.find((c) => {
            const n = String(c.name || "").trim().toLowerCase();
            return (
              /\bfull\s*mock\b/i.test(n) ||
              /\bfull\s*paper\b/i.test(n) ||
              /\bmock\s*practice\b/i.test(n) ||
              /\bmodel\s*paper\b/i.test(n)
            );
          });
          if (mockLeaf) {
            resolvedIds.push(mockLeaf._id);
            continue;
          }
        } else if (distinctSubjects.length === 1) {
          const subName = distinctSubjects[0].trim().toLowerCase();
          const subjectLeaf = children.find((c) => {
            const n = String(c.name || "").trim().toLowerCase();
            return n === subName || n.includes(subName) || subName.includes(n);
          });
          if (subjectLeaf) {
            resolvedIds.push(subjectLeaf._id);
            continue;
          }
        }
      }
      resolvedIds.push(catId);
    }
    if (resolvedIds.length > 0) {
      categoryIds = resolvedIds;
    }
  }

  for (const catId of categoryIds) {
    const cat = await categoryRepository.findById(catId);
    if (!cat) throw new ApiError(404, `Category not found: ${catId}`);
  }

  const expectedTotal = Number(data.expectedTotal) || 0;
  // Never hard-block confirm on count shortfall. Generation may stop early
  // (credits, partial paper, near-dupe prune). Save whatever unique stems arrived.
  if (
    expectedTotal > 0 &&
    questionsInput.length < expectedTotal
  ) {
    console.warn(
      `[ai-question-bank] saving ${questionsInput.length}/${expectedTotal} unique` +
        (droppedDupes > 0 ? ` (dropped ${droppedDupes} near-duplicate(s))` : '') +
        `; client may resume generation later to top up`
    );
  }

  // Each save is a new generation — never block on exam/subject display name reuse.
  const generationId = String(data.generationId || randomUUID()).trim();
  if (!generationId) throw new ApiError(400, "generationId is required");

  const existingGen =
    await aiQuestionBankRepository.findByGenerationId(generationId);
  if (existingGen) {
    throw new ApiError(
      400,
      `A generation with id "${generationId}" already exists`
    );
  }

  const overallDifficulty = data.overallDifficulty || "medium";
  const useSectionWise = data.useSectionWise ?? false;
  const sections = useSectionWise ? data.sections || [] : [];
  const bankNegativeMarks =
    Number(data.negativeMarks) >= 0 ? Number(data.negativeMarks) : 1;

  if (!questionsInput.length) {
    throw new ApiError(400, "At least one question is required");
  }

  if (useSectionWise) {
    if (!sections.length) {
      throw new ApiError(
        400,
        "sections must be configured when section-wise is enabled"
      );
    }
    const expectedCount = sections.reduce(
      (sum, s) => sum + Number(s.count || 0),
      0
    );
    // After dedupe, allow fewer than section sum (empty seats were duplicates)
    if (questionsInput.length > expectedCount) {
      throw new ApiError(
        400,
        `Number of questions (${questionsInput.length}) exceeds total count (${expectedCount})`
      );
    }
  }

  questionsInput.forEach((q, i) => validateQuestionInput(q, i));

  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const bank = await aiQuestionBankRepository.create(
      {
        name: bankName,
        generationId,
        categories: categoryIds,
        overallDifficulty,
        useSectionWise,
        negativeMarks: useSectionWise ? 0 : bankNegativeMarks,
        durationMinutes:
          Number(data.durationMinutes) > 0
            ? Number(data.durationMinutes)
            : null,
        sections: sections.map((s, idx) => ({
          id: s.id ?? idx + 1,
          name: s.name || `Section ${idx + 1}`,
          count: s.count,
          difficulty: s.difficulty || overallDifficulty,
          timeMinutes: s.timeMinutes ?? 0,
          negativeMarks:
            Number(s.negativeMarks) >= 0 ? Number(s.negativeMarks) : 1,
          contentType: s.contentType === "image" ? "image" : "text",
        })),
        aiProvider: data.aiProvider || "gemini",
        examType: text(data.examType),
        examPaper: text(data.examPaper),
        generationTopic: generationTopic || data.generationTopic || null,
        // Answerable MCQs: connected children count individually (not the parent row).
        questionCount: questionsInput.reduce((n, q) => {
          if (String(q?.questionType || "").toLowerCase() === "connected") {
            const subs = q.subQuestions || q.connectedQuestions || [];
            return n + (Array.isArray(subs) ? subs.length : 0);
          }
          return n + 1;
        }, 0),
        createdBy,
      },
      session
    );

    const createdQuestions = [];

    for (let i = 0; i < questionsInput.length; i++) {
      const q = questionsInput[i];
      const sectionIndex = useSectionWise
        ? getSectionIndexByCount(sections, i)
        : null;
      const sectionDifficulty =
        useSectionWise && sectionIndex !== null
          ? sections[sectionIndex]?.difficulty
          : null;
      const difficulty = q.difficulty || sectionDifficulty || overallDifficulty;
      const questionNegativeMarks = resolveQuestionNegativeMarks(q, i, {
        useSectionWise,
        sections,
        bankNegativeMarks,
      });
      const rawSubs = q.subQuestions ?? q.connectedQuestions ?? [];
      const firstSub = Array.isArray(rawSubs) && rawSubs[0] ? rawSubs[0] : null;
      const baseFields = {
        subject:
          q.subject ||
          firstSub?.subject ||
          (useSectionWise && sectionIndex !== null
            ? sections[sectionIndex]?.name
            : undefined),
        topic:
          q.topic ||
          q.chapter ||
          q.topicId ||
          firstSub?.topic ||
          firstSub?.chapter ||
          undefined,
        chapterId: text(q.chapterId || firstSub?.chapterId),
        subtopic: text(q.subtopic || firstSub?.subtopic),
        difficulty,
        tags: q.tags,
        aiBatchNumber: q.aiBatchNumber ?? null,
        sectionIndex,
        aiQuestionBank: bank._id,
        orderInBank: i,
        createdBy,
      };

      if (q.questionType === "connected") {
        const subs = applyNegativeMarksToConnectedSubs(
          rawSubs,
          questionNegativeMarks
        );
        validateConnectedQuestions(subs);
        const connectedTotals = getConnectedTotals(subs);
        const passageText =
          (q.paragraph && String(q.paragraph).trim()) ||
          (q.passage && String(q.passage).trim()) ||
          (q.questionText && String(q.questionText).trim()) ||
          "";
        const parentLabel =
          (q.title && String(q.title).trim()) ||
          (q.questionText && String(q.questionText).trim()) ||
          passageText.slice(0, 200);

        const [parent] = await AiQuestion.create(
          [
            {
              ...baseFields,
              questionText: parentLabel,
              questionType: "connected",
              isParent: true,
              passage: passageText,
              passageImageUrls: passageImagesFrom(q),
              ...questionImageFields(readImageList(q)),
              marks: connectedTotals.marks,
              negativeMarks: connectedTotals.negativeMarks,
              options: [],
              connectedQuestions: [],
            },
          ],
          { session }
        );

        const childIds = [];
        for (let si = 0; si < subs.length; si++) {
          const sub = subs[si];
          const { marks, negativeMarks } = normalizeSubQuestionScoring(sub);
          const [child] = await AiQuestion.create(
            [
              {
                ...baseFields,
                subject: sub.subject || baseFields.subject,
                topic: sub.topic || sub.chapter || baseFields.topic,
                ...tagFieldsFrom(sub, baseFields),
                ...questionImageFields(readImageList(sub)),
                sectionIndex: sub.sectionIndex ?? baseFields.sectionIndex,
                questionText: sub.questionText,
                questionType: sub.questionType,
                options: normalizeAiOptions(sub.options),
                correctAnswer: sub.correctAnswer,
                explanation: sub.explanation,
                marks,
                negativeMarks,
                orderInBank: i + (si + 1) * 0.001,
                parentQuestionId: parent._id,
              },
            ],
            { session }
          );
          childIds.push(child._id);
          createdQuestions.push(child);
        }

        parent.childQuestions = childIds;
        await parent.save({ session });
        createdQuestions.push(parent);
        continue;
      }

      const flatPassage =
        (q.passage && String(q.passage).trim()) ||
        (q.passageText && String(q.passageText).trim()) ||
        (q.paragraph && String(q.paragraph).trim()) ||
        "";
      const [doc] = await AiQuestion.create(
        [
          {
            ...baseFields,
            questionText: q.questionText,
            questionType: q.questionType || "single",
            options: normalizeAiOptions(q.options),
            correctAnswer: q.correctAnswer,
            explanation: q.explanation,
            marks: q.marks ?? 1,
            negativeMarks: questionNegativeMarks,
            ...questionImageFields(readImageList(q)),
            passageImageUrls: flatPassage ? passageImagesFrom(q) : [],
            // Keep singleton VA source text when FE sends passage separately
            // (all exams — prevents orphan "the author/passage" stems).
            ...(flatPassage ? { passage: flatPassage } : {}),
          },
        ],
        { session }
      );
      createdQuestions.push(doc);
    }

    await session.commitTransaction();

    // Best-effort confirmed-questions .txt log — never blocks/reverts the save.
    try {
      await logSavedBankQuestions({
        topic: String(generationTopic || data.generationTopic || bankName || "").trim(),
        bankName,
        useSectionWise,
        sections,
        questions: questionsInput,
        subjects: distinctSubjects,
      });
    } catch (logErr) {
      console.error(
        "[confirmed-questions] failed to log saved bank:",
        logErr?.message
      );
    }

    const populatedBank = await aiQuestionBankRepository.findById(bank._id);
    return {
      bank: populatedBank,
      questions: createdQuestions,
    };
  } catch (error) {
    await session.abortTransaction();
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      500,
      "Failed to create AI question bank with questions",
      error.message
    );
  } finally {
    session.endSession();
  }
};

export const getAiQuestionBanks = async (options = {}) => {
  const result = await aiQuestionBankRepository.findAll({}, options);
  return {
    ...result,
    items: result.items.map((b) => ({ ...(b.toJSON ? b.toJSON() : b), sourceType: "ai" })),
  };
};

export const getAiQuestionBankById = async (id) => {
  const bank = await aiQuestionBankRepository.findById(id);
  if (!bank) throw new ApiError(404, "AI question bank not found");
  return { ...(bank.toJSON ? bank.toJSON() : bank), sourceType: "ai" };
};

export const getAiQuestionsByBankId = async (bankId, options = {}) => {
  const bank = await aiQuestionBankRepository.findById(bankId, false);
  if (!bank) throw new ApiError(404, "AI question bank not found");
  const result = await aiQuestionBankRepository.getQuestionsByBankId(bankId, options);
  
  if (Array.isArray(result)) {
    return result.map((q) => {
      const mapped = { ...(q.toObject ? q.toObject({ virtuals: true }) : q), sourceType: "ai" };
      if (mapped.childQuestions && Array.isArray(mapped.childQuestions)) {
        mapped.childQuestions = mapped.childQuestions.map(cq => ({
          ...(cq.toObject ? cq.toObject({ virtuals: true }) : cq),
          sourceType: "ai"
        }));
      }
      return mapped;
    });
  }
  return result;
};

export const deleteAiQuestionBank = async (id) => {
  const bank = await aiQuestionBankRepository.findById(id, false);
  if (!bank) throw new ApiError(404, "AI question bank not found");
  await assertAiBankNotInUse(id, "delete");
  await aiQuestionBankRepository.deleteQuestionsByBankId(id);
  return aiQuestionBankRepository.deleteById(id);
};

export const updateAiQuestion = async (id, updateData) => {
  const existingQuestion = await AiQuestion.findById(id).populate(
    "childQuestions"
  );
  if (!existingQuestion) {
    throw new ApiError(404, "AI question not found");
  }

  await assertAiBankNotInUse(existingQuestion.aiQuestionBank, "edit");

  if (updateData.options && updateData.questionType !== "connected") {
    validateQuestionOptions(
      updateData.questionType || existingQuestion.questionType,
      updateData.options
    );
  }

  const effectiveType =
    updateData.questionType || existingQuestion.questionType;
  const hasSubQuestionsUpdate =
    Array.isArray(updateData.subQuestions) ||
    Array.isArray(updateData.connectedQuestions);
  const isConnectedEdit =
    effectiveType === "connected" || hasSubQuestionsUpdate;

  if (isConnectedEdit) {
    if (existingQuestion.parentQuestionId && !existingQuestion.isParent) {
      throw new ApiError(
        400,
        "Sub-questions cannot be converted into connected parent questions"
      );
    }

    if (!hasSubQuestionsUpdate) {
      if (
        existingQuestion.questionType !== "connected" ||
        !existingQuestion.isParent
      ) {
        throw new ApiError(
          400,
          "Connected questions must include at least one sub-question"
        );
      }
      const partialParentUpdate = {};
      if (
        Object.prototype.hasOwnProperty.call(updateData, "title") ||
        Object.prototype.hasOwnProperty.call(updateData, "questionText")
      ) {
        partialParentUpdate.questionText =
          (updateData.title && String(updateData.title).trim()) ||
          (updateData.questionText &&
            String(updateData.questionText).trim()) ||
          existingQuestion.questionText;
      }
      if (
        Object.prototype.hasOwnProperty.call(updateData, "paragraph") ||
        Object.prototype.hasOwnProperty.call(updateData, "passage")
      ) {
        partialParentUpdate.passage =
          (updateData.paragraph && String(updateData.paragraph).trim()) ||
          (updateData.passage && String(updateData.passage).trim()) ||
          existingQuestion.passage;
      }
      ["difficulty"].forEach((key) => {
        if (Object.prototype.hasOwnProperty.call(updateData, key)) {
          partialParentUpdate[key] = updateData[key];
        }
      });

      const updatedParent = await AiQuestion.findByIdAndUpdate(
        id,
        partialParentUpdate,
        { new: true }
      ).populate("childQuestions");

      if (
        partialParentUpdate.difficulty &&
        Array.isArray(existingQuestion.childQuestions) &&
        existingQuestion.childQuestions.length > 0
      ) {
        const childIds = existingQuestion.childQuestions.map(
          (child) => child?._id?.toString?.() || child?.toString?.()
        );
        await AiQuestion.updateMany(
          { _id: { $in: childIds } },
          { difficulty: partialParentUpdate.difficulty }
        );
      }

      if (partialParentUpdate.passage) {
        await AiQuestion.updateMany(
          { parentQuestionId: id },
          { passage: partialParentUpdate.passage }
        );
      }

      return updatedParent;
    }

    const subs =
      updateData.subQuestions ?? updateData.connectedQuestions ?? [];
    validateConnectedQuestions(subs);
    const connectedTotals = getConnectedTotals(subs);

    const passageText =
      (updateData.paragraph && String(updateData.paragraph).trim()) ||
      (updateData.passage && String(updateData.passage).trim()) ||
      (updateData.questionText && String(updateData.questionText).trim()) ||
      (existingQuestion.passage && String(existingQuestion.passage).trim()) ||
      "";
    if (!passageText) {
      throw new ApiError(
        400,
        "Connected question passage/paragraph is required"
      );
    }

    const parentLabel =
      (updateData.title && String(updateData.title).trim()) ||
      (updateData.questionText && String(updateData.questionText).trim()) ||
      (existingQuestion.questionText &&
        String(existingQuestion.questionText).trim()) ||
      passageText.slice(0, 200);

    const parentUpdate = {
      questionText: parentLabel,
      passage: passageText,
      difficulty: updateData.difficulty ?? existingQuestion.difficulty,
    };

    const existingChildIds = (existingQuestion.childQuestions || []).map(
      (child) => child?._id?.toString?.() || child?.toString?.()
    );
    const existingChildIdSet = new Set(existingChildIds);
    const incomingChildIds = new Set();
    const newChildIds = [];

    for (const sub of subs) {
      const { marks, negativeMarks } = normalizeSubQuestionScoring(sub);
      const subIdStr = sub._id ? String(sub._id) : sub.id ? String(sub.id) : null;
      const existingChild = (existingQuestion.childQuestions || []).find(
        (child) => subIdStr && String(child?._id) === subIdStr
      );
      const subData = {
        questionText: sub.questionText,
        questionType: sub.questionType,
        options: preserveOptionImages(sub.options, existingChild?.options),
        correctAnswer: sub.correctAnswer,
        explanation: sub.explanation,
        difficulty: parentUpdate.difficulty,
        marks,
        negativeMarks,
      };

      if (subIdStr && existingChildIdSet.has(subIdStr)) {
        await AiQuestion.findByIdAndUpdate(subIdStr, subData);
        newChildIds.push(subIdStr);
        incomingChildIds.add(subIdStr);
      } else {
        const child = await AiQuestion.create({
          ...subData,
          aiQuestionBank: existingQuestion.aiQuestionBank,
          sectionIndex: existingQuestion.sectionIndex,
          subject: sub.subject || existingQuestion.subject,
          topic: sub.topic || sub.chapter || existingQuestion.topic,
          ...tagFieldsFrom(sub, existingQuestion),
          orderInBank: existingQuestion.orderInBank,
          createdBy: existingQuestion.createdBy,
          parentQuestionId: existingQuestion._id,
        });
        const createdIdStr = child?._id?.toString?.() || String(child._id);
        newChildIds.push(createdIdStr);
        incomingChildIds.add(createdIdStr);
      }
    }

    const removedChildIds = existingChildIds.filter(
      (cid) => !incomingChildIds.has(cid)
    );
    if (removedChildIds.length > 0) {
      await AiQuestion.deleteMany({ _id: { $in: removedChildIds } });
    }

    const updatedParent = await AiQuestion.findByIdAndUpdate(
      id,
      {
        ...parentUpdate,
        questionType: "connected",
        marks: connectedTotals.marks,
        negativeMarks: connectedTotals.negativeMarks,
        childQuestions: newChildIds,
        connectedQuestions: [],
        options: [],
        correctAnswer: undefined,
        isParent: true,
      },
      { new: true }
    ).populate(
      "childQuestions",
      "questionText questionType options correctAnswer explanation marks negativeMarks imageUrl imageUrls passageImageUrls subject topic chapterId subtopic sectionIndex"
    );

    return updatedParent;
  }

  // If a connected parent question is being converted back into a standalone question
  if (existingQuestion.isParent && existingQuestion.questionType === "connected") {
    const existingChildIds = (existingQuestion.childQuestions || []).map(
      (child) => child?._id?.toString?.() || child?.toString?.()
    );
    if (existingChildIds.length > 0) {
      await AiQuestion.deleteMany({ _id: { $in: existingChildIds } });
    }
    updateData.isParent = false;
    updateData.childQuestions = [];
    updateData.passage = "";
  }

  const questionUpdatePayload = { ...updateData };
  if (existingQuestion.parentQuestionId && !existingQuestion.isParent) {
    delete questionUpdatePayload.paragraph;
  }
  // Images and tags are owned by their dedicated endpoints; content edits keep them.
  ["imageUrl", "imageUrls", "passageImageUrls", "chapterId", "subtopic", "_id", "id"].forEach(
    (key) => delete questionUpdatePayload[key]
  );
  if (Array.isArray(questionUpdatePayload.options)) {
    questionUpdatePayload.options = preserveOptionImages(
      questionUpdatePayload.options,
      existingQuestion.options
    );
    // Keep correctAnswer in sync with isCorrect flags (edit form can drift).
    const qType =
      questionUpdatePayload.questionType || existingQuestion.questionType;
    const correctOpts = questionUpdatePayload.options.filter((o) => o.isCorrect);
    if (qType === "multiple") {
      questionUpdatePayload.correctAnswer = correctOpts.map(
        (o) => o.text || o.imageUrl || ""
      );
    } else if (qType === "single" || qType === "integer") {
      const one = correctOpts[0];
      if (one) {
        questionUpdatePayload.correctAnswer =
          one.text || one.imageUrl || questionUpdatePayload.correctAnswer;
      }
    } else if (qType === "true_false") {
      const idx = questionUpdatePayload.options.findIndex((o) => o.isCorrect);
      if (idx === 0) questionUpdatePayload.correctAnswer = true;
      if (idx === 1) questionUpdatePayload.correctAnswer = false;
    }
  }

  const updatedQuestion = await AiQuestion.findByIdAndUpdate(
    id,
    questionUpdatePayload,
    { new: true }
  );

  if (existingQuestion.parentQuestionId) {
    const passageText =
      (updateData.paragraph && String(updateData.paragraph).trim()) ||
      (updateData.passage && String(updateData.passage).trim());
    if (passageText) {
      await AiQuestion.findByIdAndUpdate(existingQuestion.parentQuestionId, {
        passage: passageText,
      });
      await AiQuestion.updateMany(
        { parentQuestionId: existingQuestion.parentQuestionId },
        { passage: passageText }
      );
    }

    const siblings = await AiQuestion.find({
      parentQuestionId: existingQuestion.parentQuestionId,
    }).select("marks negativeMarks");
    const parentMarks = siblings.reduce(
      (sum, s) => sum + (Number(s.marks) || 0),
      0
    );
    const parentNegMarks = siblings.reduce(
      (sum, s) => sum + (Number(s.negativeMarks) || 0),
      0
    );
    await AiQuestion.findByIdAndUpdate(existingQuestion.parentQuestionId, {
      marks: parentMarks,
      negativeMarks: parentNegMarks,
    });
  }

  return updatedQuestion;
};

const findEditableAiQuestion = async (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, "Invalid AI question id");
  }
  const question = await AiQuestion.findById(id).lean();
  if (!question) throw new ApiError(404, "AI question not found");
  await assertAiBankNotInUse(question.aiQuestionBank, "edit");
  return question;
};

export const updateAiQuestionTags = async (id, { chapter, chapterId, subtopic }) => {
  await findEditableAiQuestion(id);
  return AiQuestion.findByIdAndUpdate(
    id,
    {
      $set: {
        topic: text(chapter),
        chapterId: text(chapterId),
        subtopic: text(subtopic),
      },
    },
    { new: true }
  ).lean();
};

const IMAGE_EXT_BY_MIME = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Replace image lists for one AI question. Only image fields are written.
 * `manifest` lists the existing URLs to keep per target; new files are
 * appended using field names question, passage, and option_<index>.
 */
export const updateAiQuestionImages = async (id, manifest = {}, files = []) => {
  const question = await findEditableAiQuestion(id);
  const filesByField = new Map();
  for (const file of files || []) {
    if (!IMAGE_EXT_BY_MIME[file.mimetype]) {
      throw new ApiError(400, "Only JPG, PNG, and WebP images are allowed");
    }
    const list = filesByField.get(file.fieldname) || [];
    list.push(file);
    filesByField.set(file.fieldname, list);
  }

  const allowedFields = new Set();
  const targets = [];
  const addTarget = (field, current, keep) => {
    allowedFields.add(field);
    const kept = toImageList(keep);
    if (kept.some((url) => !current.includes(url))) {
      throw new ApiError(400, "Unknown image in the keep list");
    }
    const uploads = filesByField.get(field) || [];
    if (kept.length + uploads.length > MAX_AI_IMAGES_PER_TARGET) {
      throw new ApiError(
        400,
        `At most ${MAX_AI_IMAGES_PER_TARGET} images are allowed per target`
      );
    }
    const target = { field, current, kept, uploads, result: kept };
    targets.push(target);
    return target;
  };

  const isParent = question.isParent || question.questionType === "connected";
  let questionTarget = null;
  if (manifest.question !== undefined) {
    if (isParent) {
      throw new ApiError(400, "Use passage images for a connected passage");
    }
    questionTarget = addTarget("question", readImageList(question), manifest.question);
  }

  let passageOwner = null;
  let passageTarget = null;
  if (manifest.passage !== undefined) {
    passageOwner = question.parentQuestionId
      ? await AiQuestion.findById(question.parentQuestionId).lean()
      : question;
    if (!passageOwner || !text(passageOwner.passage)) {
      throw new ApiError(400, "This question has no passage");
    }
    passageTarget = addTarget(
      "passage",
      toImageList(passageOwner.passageImageUrls),
      manifest.passage
    );
  }

  const optionTargets = new Map();
  for (const entry of manifest.options || []) {
    const option = question.options?.[entry.index];
    if (!option) throw new ApiError(400, `Option ${entry.index + 1} does not exist`);
    if (optionTargets.has(entry.index)) {
      throw new ApiError(400, "Duplicate option image target");
    }
    optionTargets.set(
      entry.index,
      addTarget(`option_${entry.index}`, readImageList(option), entry.keep)
    );
  }

  for (const field of filesByField.keys()) {
    if (!allowedFields.has(field)) {
      throw new ApiError(400, `Unexpected image field: ${field}`);
    }
  }

  const uploaded = [];
  try {
    for (const target of targets) {
      const urls = await Promise.all(
        target.uploads.map(async (file) => {
          const url = await uploadImageToCloudinary(
            file.buffer,
            `ai-paper.${IMAGE_EXT_BY_MIME[file.mimetype]}`,
            AI_PAPER_IMAGE_FOLDER,
            file.mimetype
          );
          uploaded.push(url);
          return url;
        })
      );
      target.result = [...target.kept, ...urls];
    }

    const set = {};
    if (questionTarget) Object.assign(set, questionImageFields(questionTarget.result));
    if (passageTarget && String(passageOwner._id) === String(question._id)) {
      set.passageImageUrls = passageTarget.result;
    }
    if (optionTargets.size) {
      set.options = question.options.map((option, index) => {
        const target = optionTargets.get(index);
        if (!target) return option;
        const { imageUrl: _legacy, imageUrls: _many, ...rest } = option;
        return { ...rest, ...optionImageFields(target.result) };
      });
    }

    if (Object.keys(set).length) {
      await AiQuestion.updateOne({ _id: question._id }, { $set: set });
    }
    if (passageTarget && String(passageOwner._id) !== String(question._id)) {
      await AiQuestion.updateOne(
        { _id: passageOwner._id },
        { $set: { passageImageUrls: passageTarget.result } }
      );
    }
  } catch (error) {
    await Promise.all(uploaded.map((url) => deleteFileFromCloudinary(url).catch(() => {})));
    throw error;
  }

  const removed = targets.flatMap((t) => t.current.filter((url) => !t.kept.includes(url)));
  removed
    .filter((url) => url.includes(`/${AI_PAPER_IMAGE_FOLDER}/`))
    .forEach((url) => deleteFileFromCloudinary(url).catch(() => {}));

  const updated = await AiQuestion.findById(question._id).lean();
  return {
    ...updated,
    passageImageUrls: passageTarget ? passageTarget.result : updated.passageImageUrls,
    sourceType: "ai",
  };
};

export default {
  updateAiQuestionTags,
  updateAiQuestionImages,
  createAiQuestionBankWithQuestions,
  getAiQuestionBanks,
  getAiQuestionBankById,
  getAiQuestionsByBankId,
  deleteAiQuestionBank,
  updateAiQuestion,
};
