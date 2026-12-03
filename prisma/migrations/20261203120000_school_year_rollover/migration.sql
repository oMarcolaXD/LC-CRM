-- Virada do ano letivo: situação do aluno, histórico de série e registro das viradas.
-- Só adiciona coisas: nenhum dado existente é alterado (todos os alunos começam ACTIVE).

-- CreateEnum
CREATE TYPE "StudentStatus" AS ENUM ('ACTIVE', 'GRADUATED', 'FORMER');

-- AlterTable
ALTER TABLE "students" ADD COLUMN "status" "StudentStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN "statusChangedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "students_status_idx" ON "students"("status");

-- CreateTable
CREATE TABLE "student_grade_history" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "grade" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_grade_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "student_grade_history_studentId_year_key" ON "student_grade_history"("studentId", "year");

-- CreateIndex
CREATE INDEX "student_grade_history_year_grade_idx" ON "student_grade_history"("year", "grade");

-- AddForeignKey
ALTER TABLE "student_grade_history" ADD CONSTRAINT "student_grade_history_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "school_year_rollovers" (
    "id" TEXT NOT NULL,
    "fromYear" INTEGER NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedById" TEXT,
    "promoted" INTEGER NOT NULL,
    "graduated" INTEGER NOT NULL,
    "kept" INTEGER NOT NULL,

    CONSTRAINT "school_year_rollovers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "school_year_rollovers_fromYear_key" ON "school_year_rollovers"("fromYear");
