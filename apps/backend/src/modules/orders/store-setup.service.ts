import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { CatalogRow, StoreSettings } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';
import { text } from '../procurement/procurement.common';
import { toSettings } from './orders.common';
import { DescriptionDto, DriverDto, PublishDto, StoreSettingsDto, VehicleDto, ZoneDto } from './orders.dto';

const byName = { name: 'asc' } as const;

/** Réglages de la boutique : adresse, conditions, zones, chauffeurs, véhicules et articles publiés. */
@Injectable()
export class StoreSetupService {
  constructor(private readonly prisma: PrismaService) {}

  async setup(companyId: string) {
    const where = { companyId };
    const [store, zones, drivers, vehicles, branches, company] = await Promise.all([
      this.prisma.onlineStore.findUnique({ where }),
      this.prisma.deliveryZone.findMany({ where, orderBy: byName }),
      this.prisma.driver.findMany({ where, orderBy: byName }),
      this.prisma.vehicle.findMany({ where, orderBy: byName }),
      this.prisma.branch.findMany({ where, orderBy: byName, select: { id: true, name: true } }),
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
    ]);
    return {
      settings: toSettings(store),
      zones: zones.map(({ id, name, fee, freeFrom, delay, isActive }) => ({
        id, name, fee, freeFrom, delay, isActive,
      })),
      drivers: drivers.map(({ id, name, phone, isActive }) => ({ id, name, phone, isActive })),
      vehicles: vehicles.map(({ id, name, registration, isActive }) => ({
        id, name, registration, isActive,
      })),
      branches,
      seller: {
        name: company.legalName ?? company.name,
        taxId: company.taxId,
        address: company.address,
        phone: company.phone,
      },
    };
  }

  async saveSettings(companyId: string, input: StoreSettingsDto): Promise<StoreSettings> {
    const data = { ...input, intro: input.intro.trim(), terms: input.terms.trim() };
    if (
      input.branchId &&
      !(await this.prisma.branch.findFirst({ where: { id: input.branchId, companyId } }))
    ) {
      throw new NotFoundException('Établissement introuvable.');
    }
    if (input.isActive) await this.assertPublishable(companyId, data);
    return this.unique('Cette adresse de boutique est déjà prise.', async () =>
      toSettings(
        await this.prisma.onlineStore.upsert({
          where: { companyId },
          create: { ...data, companyId },
          update: data,
        }),
      ),
    );
  }

  /** La loi demande ces informations avant toute commande (loi 2000-83, art. 25). */
  private async assertPublishable(companyId: string, input: StoreSettingsDto): Promise<void> {
    const [company, zones] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
      this.prisma.deliveryZone.count({ where: { companyId, isActive: true } }),
    ]);
    const missing = [
      input.slug ? null : 'l’adresse de la boutique',
      input.branchId ? null : 'l’établissement qui prépare',
      company.address?.trim() ? null : 'l’adresse de l’entreprise (page « Conformité fiscale »)',
      company.phone?.trim() ? null : 'le téléphone de l’entreprise (page « Conformité fiscale »)',
      input.terms.length >= 50 ? null : 'les conditions de vente',
      input.pickupEnabled || input.deliveryEnabled ? null : 'le retrait ou la livraison',
      input.deliveryEnabled && zones === 0 ? 'au moins une zone de livraison' : null,
    ].filter(Boolean);
    if (missing.length > 0) {
      throw new BadRequestException(`Avant d’ouvrir la boutique, renseignez : ${missing.join(', ')}.`);
    }
  }

  saveZone(companyId: string, { id, ...input }: ZoneDto): Promise<unknown> {
    const data = { ...input, name: input.name.trim(), delay: input.delay.trim() };
    return this.unique('Cette zone existe déjà.', async () =>
      id
        ? this.found(await this.prisma.deliveryZone.updateMany({ where: { id, companyId }, data }))
        : this.prisma.deliveryZone.create({ data: { ...data, companyId } }),
    );
  }

  async saveDriver(companyId: string, { id, ...input }: DriverDto): Promise<void> {
    const data = { ...input, name: input.name.trim(), phone: text(input.phone) };
    if (id) this.found(await this.prisma.driver.updateMany({ where: { id, companyId }, data }));
    else await this.prisma.driver.create({ data: { ...data, companyId } });
  }

  saveVehicle(companyId: string, { id, ...input }: VehicleDto): Promise<unknown> {
    const data = { ...input, name: input.name.trim(), registration: input.registration.trim() };
    return this.unique('Cette immatriculation existe déjà.', async () =>
      id
        ? this.found(await this.prisma.vehicle.updateMany({ where: { id, companyId }, data }))
        : this.prisma.vehicle.create({ data: { ...data, companyId } }),
    );
  }

  catalog(companyId: string): Promise<CatalogRow[]> {
    return this.prisma.product.findMany({
      where: { companyId },
      select: {
        id: true, name: true, category: true, price: true, unit: true, imageUrl: true,
        isOnline: true, onlineDescription: true,
      },
      orderBy: byName,
    });
  }

  async publish(companyId: string, input: PublishDto): Promise<void> {
    await this.prisma.product.updateMany({
      where: { companyId, id: { in: input.productIds } },
      data: { isOnline: input.isOnline },
    });
  }

  async describe(companyId: string, id: number, input: DescriptionDto): Promise<void> {
    this.found(
      await this.prisma.product.updateMany({
        where: { companyId, id },
        data: { onlineDescription: text(input.description) },
      }),
    );
  }

  private found({ count }: { count: number }): void {
    if (count === 0) throw new NotFoundException('Fiche introuvable.');
  }

  private async unique<T>(message: string, action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(message);
      }
      throw error;
    }
  }
}
