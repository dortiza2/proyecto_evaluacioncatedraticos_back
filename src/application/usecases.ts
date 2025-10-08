import { EvaluationBody } from "@shared";
import * as EvalRepo from "../infrastructure/repositories/evaluation.repo";
import * as TeacherRepo from "../infrastructure/repositories/teacher.repo";

export async function SubmitEvaluation(input: any) {
  const body = EvaluationBody.parse(input);
  await EvalRepo.insertEvaluation(body);
  return { ok: true };
}

export async function GetTeachers() {
  return TeacherRepo.listTeachers();
}

export async function GetStats() {
  return EvalRepo.stats();
}

export async function GetComments() {
  return EvalRepo.comments();
}

export async function ExportIA() {
  return EvalRepo.iaView();
}