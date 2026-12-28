import { Injectable } from '@nestjs/common';

import { BadRequestException } from '@nestjs/common';
import { SaleEvent, SalePageEvent } from '@caisse/types';

import { CreateSaleInput, RefundInput, SaleQuery, SalesRepository } from './sales.repository';

@Injectable()
export class SalesService {
  constructor(private readonly salesRepository: SalesRepository) {}

  async findAll(companyId: string, branchId: string, query: SaleQuery): Promise<SalePageEvent> {
    if (query.from && query.to && new Date(query.from) > new Date(query.to)) {
      throw new BadRequestException('La date de début doit précéder la date de fin.');
    }
    if (query.pageSize > 100) {
      throw new BadRequestException('La taille de page maximale est de 100.');
    }
    return this.salesRepository.findAll(companyId, branchId, query);
  }

  async findById(id: string, companyId: string, branchId: string): Promise<SaleEvent | null> {
    return this.salesRepository.findById(id, companyId, branchId);
  }

  async create(
    payload: Omit<CreateSaleInput, 'companyId' | 'branchId' | 'customerName'> & {
      customerName?: string;
    },
    scope: { companyId: string; branchId: string },
    actorUserId: string,
    priceOverrideApprovedById?: string,
  ): Promise<SaleEvent> {
    return this.salesRepository.create(
      {
        ...payload,
        ...scope,
        customerName: payload.customerName?.trim() || 'Client comptoir',
      },
      actorUserId,
      priceOverrideApprovedById,
    );
  }

  async update(
    id: string,
    companyId: string,
    branchId: string,
    status: SaleEvent['status'],
    actorUserId: string,
  ): Promise<SaleEvent | null> {
    return this.salesRepository.update(id, companyId, branchId, status, actorUserId);
  }

  async remove(
    id: string,
    companyId: string,
    branchId: string,
    actorUserId: string,
    registerId: string,
  ): Promise<boolean> {
    return this.salesRepository.remove(id, companyId, branchId, actorUserId, registerId);
  }

  async refund(
    id: string,
    companyId: string,
    branchId: string,
    actorUserId: string,
    input: RefundInput,
    registerId: string,
  ): Promise<SaleEvent> {
    const reason = input.reason.trim();
    if (!reason) {
      throw new BadRequestException('Le motif du remboursement est obligatoire.');
    }
    return this.salesRepository.refund(
      id,
      companyId,
      branchId,
      actorUserId,
      { ...input, reason },
      registerId,
    );
  }
}
