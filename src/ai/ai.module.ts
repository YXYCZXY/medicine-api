import { Module } from '@nestjs/common';
import { AiController } from './ai.controller.js';
import { MedicineParserService } from './ai-parser/medicine-parser.service.js';
import { MedicalRecordParserService } from './ai-parser/medical-record-parser.service.js';
import { ReminderParserService } from './ai-parser/reminder-parser.service.js';
import { AiRouterService } from './ai-router.service.js';
import { OllamaService } from './ollama.service.js';
import { AiOrchestratorService } from './ai-orchestrator.service.js';
import { AiDataService } from './ai-data.service.js';
import { AiOperationsService } from './operations/ai-operations.service.js';
import { MedicinesModule } from '../modules/medicines/medicines.module.js';
import { VisitsModule } from '../modules/visits/visits.module.js';
import { RemindersModule } from '../modules/reminders/reminders.module.js';

@Module({
  imports: [MedicinesModule, VisitsModule, RemindersModule],
  controllers: [AiController],
  providers: [OllamaService, MedicineParserService, MedicalRecordParserService, ReminderParserService, AiRouterService, AiDataService, AiOperationsService, AiOrchestratorService],
})
export class AiModule {}
