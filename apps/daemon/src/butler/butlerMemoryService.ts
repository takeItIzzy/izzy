import type { ButlerMemory, ButlerMemorySource } from '@izzy/shared';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { ButlerMemoryRepo } from './repos/butlerMemoryRepo';

export const MAX_BUTLER_MEMORIES = 100;

export class ButlerMemoryService {
  constructor(
    private readonly memoryRepo: ButlerMemoryRepo,
    private readonly eventBus: EventBus,
  ) {}

  list(): ButlerMemory[] {
    return this.memoryRepo.listAll();
  }

  count(): number {
    return this.memoryRepo.count();
  }

  add(content: string, source: ButlerMemorySource): ButlerMemory {
    const trimmed = content.trim();
    if (!trimmed) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Memory content cannot be blank');
    }
    if (trimmed.length > 500) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Memory content must be 500 characters or fewer');
    }
    if (this.memoryRepo.count() >= MAX_BUTLER_MEMORIES) {
      throw new AppError(
        409,
        'BUTLER_MEMORY_LIMIT',
        `Butler memory limit reached (${MAX_BUTLER_MEMORIES})`,
      );
    }
    const memory = this.memoryRepo.insert(trimmed, source);
    this.eventBus.publish({ type: 'butler_memory_upserted', memory });
    return memory;
  }

  update(id: string, content: string): ButlerMemory {
    const trimmed = content.trim();
    if (!trimmed) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Memory content cannot be blank');
    }
    if (trimmed.length > 500) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Memory content must be 500 characters or fewer');
    }
    const updated = this.memoryRepo.update(id, trimmed);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', `Butler memory not found: ${id}`);
    }
    this.eventBus.publish({ type: 'butler_memory_upserted', memory: updated });
    return updated;
  }

  remove(id: string): void {
    if (!this.memoryRepo.delete(id)) {
      throw new AppError(404, 'NOT_FOUND', `Butler memory not found: ${id}`);
    }
    this.eventBus.publish({ type: 'butler_memory_deleted', memoryId: id });
  }
}
