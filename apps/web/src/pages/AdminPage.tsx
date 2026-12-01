import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  BUSINESS_TYPES,
  BUSINESS_TYPE_LABELS,
  STAFF_ROLE_LABELS,
  type BusinessType,
  type StaffRoleCode,
} from '@caisse/types';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useAuth, useWorkspace } from '../auth/AuthContext';
import {
  AdminBranch,
  AdminCompany,
  AdminPermission,
  AdminRole,
  AdminUser,
  createAdminBranch,
  createAdminUser,
  deleteAdminUser,
  getAdminBranches,
  getAdminCompany,
  getAdminPermissions,
  getAdminRoles,
  getAdminUsers,
  updateAdminCompany,
  updateAdminUser,
} from '../lib/api';
import { Navigate } from 'react-router-dom';

type UserForm = {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  defaultBranchId: string;
  roleCodes: string[];
};

const EMPTY_USER: UserForm = {
  email: '',
  password: '',
  firstName: '',
  lastName: '',
  defaultBranchId: '',
  roleCodes: [],
};

export function AdminPage() {
  const { token, workspace: session } = useAuth();
  const workspace = useWorkspace();
  const isOwner = workspace.user.roles.includes('owner');
  const isManager = workspace.user.roles.includes('manager');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const [branches, setBranches] = useState<AdminBranch[]>([]);
  const [company, setCompany] = useState<AdminCompany | null>(null);
  const [companyName, setCompanyName] = useState('');
  const [companyType, setCompanyType] = useState<BusinessType>('retail');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [userForm, setUserForm] = useState<UserForm>(EMPTY_USER);
  const [branchName, setBranchName] = useState('');
  const [branchType, setBranchType] = useState<BusinessType | ''>('');

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextUsers, nextRoles, nextPermissions, nextBranches, nextCompany] = await Promise.all([
        getAdminUsers(token),
        getAdminRoles(token),
        getAdminPermissions(token),
        getAdminBranches(token),
        getAdminCompany(token),
      ]);
      setUsers(nextUsers);
      setRoles(nextRoles);
      setPermissions(nextPermissions);
      setBranches(nextBranches);
      setCompany(nextCompany);
      setCompanyName(nextCompany.name);
      setCompanyType(nextCompany.businessType);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Impossible de charger les données administratives.',
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  useEffect(() => {
    if (!editingUserId && !userForm.roleCodes.length && roles.length) {
      setUserForm((current) => ({ ...current, roleCodes: [roles[0].code] }));
    }
  }, [editingUserId, roles, userForm.roleCodes.length]);

  const assignableRoles = useMemo(
    () => roles.filter((role) => isOwner || !['owner', 'manager'].includes(role.code)),
    [isOwner, roles],
  );

  const beginEdit = (user: AdminUser) => {
    setEditingUserId(user.id);
    setUserForm({
      email: user.email,
      password: '',
      firstName: user.firstName ?? '',
      lastName: user.lastName ?? '',
      defaultBranchId: user.defaultBranchId ?? '',
      roleCodes: user.roles.map((role) => role.code),
    });
    setNotice('');
  };

  const resetUserForm = () => {
    setEditingUserId(null);
    setUserForm({ ...EMPTY_USER, roleCodes: assignableRoles[0] ? [assignableRoles[0].code] : [] });
  };

  const saveUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        email: userForm.email.trim(),
        firstName: userForm.firstName.trim(),
        lastName: userForm.lastName.trim(),
        defaultBranchId: userForm.defaultBranchId || undefined,
        roleCodes: userForm.roleCodes,
      };
      if (editingUserId) {
        await updateAdminUser(token, editingUserId, {
          ...payload,
          ...(userForm.password ? { password: userForm.password } : {}),
        });
        setNotice('Le compte utilisateur a été modifié.');
      } else {
        if (!userForm.password)
          throw new Error('Un mot de passe est requis pour le nouveau compte.');
        await createAdminUser(token, { ...payload, password: userForm.password });
        setNotice('Le compte utilisateur a été créé.');
      }
      resetUserForm();
      await loadAdminData();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : 'Impossible d’enregistrer le compte.',
      );
    } finally {
      setSaving(false);
    }
  };

  const removeUser = async (user: AdminUser) => {
    if (user.id === session?.user.id) return;
    if (!window.confirm(`Supprimer le compte de ${user.email} ?`)) return;
    setError('');
    setNotice('');
    try {
      await deleteAdminUser(token, user.id);
      setNotice('Le compte utilisateur a été supprimé.');
      await loadAdminData();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : 'Impossible de supprimer le compte.',
      );
    }
  };

  const addBranch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await createAdminBranch(token, {
        name: branchName.trim(),
        ...(branchType ? { businessType: branchType } : {}),
      });
      setBranchName('');
      setBranchType('');
      setNotice('L’établissement a été ajouté à votre entreprise.');
      await loadAdminData();
    } catch (branchError) {
      setError(
        branchError instanceof Error ? branchError.message : 'Impossible de créer l’établissement.',
      );
    } finally {
      setSaving(false);
    }
  };

  const saveCompany = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = await updateAdminCompany(token, {
        name: companyName.trim(),
        businessType: companyType,
      });
      setCompany(updated);
      setNotice('Les informations de l’entreprise ont été mises à jour.');
    } catch (companyError) {
      setError(
        companyError instanceof Error
          ? companyError.message
          : 'Impossible de modifier l’entreprise.',
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleRole = (roleCode: string) => {
    setUserForm((current) => ({
      ...current,
      roleCodes: current.roleCodes.includes(roleCode)
        ? current.roleCodes.filter((code) => code !== roleCode)
        : [...current.roleCodes, roleCode],
    }));
  };

  if (!isOwner && !isManager) return <Navigate to="/" replace />;

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Administration</p>
          <h1>Équipe et établissements</h1>
          <p className="muted">
            Gérez les accès de {company?.name ?? workspace.company.name} et consultez les rôles
            disponibles.
          </p>
        </div>
        <button
          type="button"
          className="secondary-button refresh-button"
          onClick={() => void loadAdminData()}
          disabled={loading}
        >
          ↻ Actualiser
        </button>
      </div>

      {error ? <div className="notice error-notice">{error}</div> : null}
      {notice ? <div className="notice success-notice">{notice}</div> : null}
      {loading ? <div className="empty-state">Chargement de l’administration…</div> : null}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Entreprise active</h2>
            <p className="muted">Les données affichées sont limitées à votre entreprise.</p>
          </div>
        </div>
        <div className="metric-row">
          <article className="metric-card">
            <span>Établissements</span>
            <strong>{branches.length}</strong>
          </article>
        </div>
        {isOwner ? (
          <form className="product-form" onSubmit={(event) => void saveCompany(event)}>
            <div className="form-grid">
              <label>
                Nom
                <input
                  required
                  minLength={2}
                  maxLength={160}
                  value={companyName}
                  onChange={(event) => setCompanyName(event.target.value)}
                />
              </label>
              <label>
                Activité principale
                <select
                  value={companyType}
                  onChange={(event) => setCompanyType(event.target.value as BusinessType)}
                >
                  {BUSINESS_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {BUSINESS_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button type="submit" className="primary-button" disabled={saving}>
              Enregistrer l’entreprise
            </button>
          </form>
        ) : (
          <p>
            <strong>{company?.name ?? workspace.company.name}</strong>
            {' · '}
            {BUSINESS_TYPE_LABELS[company?.businessType ?? workspace.businessType]}
          </p>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Comptes utilisateurs</h2>
            <p className="muted">Les mots de passe ne sont jamais renvoyés par l’API.</p>
          </div>
        </div>
        <form className="product-form" onSubmit={(event) => void saveUser(event)}>
          <div className="form-grid">
            <label>
              Prénom
              <input
                value={userForm.firstName}
                onChange={(event) =>
                  setUserForm((current) => ({ ...current, firstName: event.target.value }))
                }
                maxLength={100}
              />
            </label>
            <label>
              Nom
              <input
                value={userForm.lastName}
                onChange={(event) =>
                  setUserForm((current) => ({ ...current, lastName: event.target.value }))
                }
                maxLength={100}
              />
            </label>
            <label>
              Adresse e-mail
              <input
                required
                type="email"
                value={userForm.email}
                onChange={(event) =>
                  setUserForm((current) => ({ ...current, email: event.target.value }))
                }
                maxLength={320}
              />
            </label>
            <label>
              {editingUserId ? 'Nouveau mot de passe (facultatif)' : 'Mot de passe'}
              <input
                required={!editingUserId}
                type="password"
                minLength={8}
                maxLength={128}
                value={userForm.password}
                onChange={(event) =>
                  setUserForm((current) => ({ ...current, password: event.target.value }))
                }
              />
            </label>
            <label>
              Établissement par défaut
              <select
                value={userForm.defaultBranchId}
                onChange={(event) =>
                  setUserForm((current) => ({ ...current, defaultBranchId: event.target.value }))
                }
              >
                <option value="">Aucun</option>
                {branches.map((branch) => (
                  <option value={branch.id} key={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset>
            <legend>Rôles</legend>
            <div className="filter-tabs">
              {assignableRoles.map((role) => (
                <label key={role.id}>
                  <input
                    type="checkbox"
                    checked={userForm.roleCodes.includes(role.code)}
                    onChange={() => toggleRole(role.code)}
                  />
                  {STAFF_ROLE_LABELS[role.code as StaffRoleCode] ?? role.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="form-actions">
            <button
              type="submit"
              className="primary-button"
              disabled={saving || !userForm.roleCodes.length}
            >
              {saving
                ? 'Enregistrement…'
                : editingUserId
                  ? 'Enregistrer les modifications'
                  : 'Créer le compte'}
            </button>
            {editingUserId ? (
              <button type="button" className="secondary-button" onClick={resetUserForm}>
                Annuler
              </button>
            ) : null}
          </div>
        </form>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Utilisateur</th>
                <th>Établissement par défaut</th>
                <th>Rôles</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <strong>
                      {[user.firstName, user.lastName].filter(Boolean).join(' ') || user.email}
                    </strong>
                    <div className="cell-muted">{user.email}</div>
                  </td>
                  <td>{user.defaultBranch?.name ?? 'Non défini'}</td>
                  <td>
                    {user.roles
                      .map((role) => STAFF_ROLE_LABELS[role.code as StaffRoleCode] ?? role.name)
                      .join(', ')}
                  </td>
                  <td>
                    {isOwner ||
                    !user.roles.some((role) => ['owner', 'manager'].includes(role.code)) ? (
                      <button type="button" className="text-button" onClick={() => beginEdit(user)}>
                        Modifier
                      </button>
                    ) : null}
                    {user.id !== session?.user.id &&
                    (isOwner ||
                      !user.roles.some((role) => ['owner', 'manager'].includes(role.code))) ? (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => void removeUser(user)}
                      >
                        Supprimer
                      </button>
                    ) : user.id === session?.user.id ? (
                      <span className="cell-muted">Votre compte</span>
                    ) : null}
                  </td>
                </tr>
              ))}
              {!users.length ? (
                <tr>
                  <td colSpan={4}>Aucun utilisateur pour cette entreprise.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Établissements</h2>
            <p className="muted">
              Un utilisateur ne peut être rattaché qu’à un établissement de son entreprise.
            </p>
          </div>
        </div>
        <form className="product-form" onSubmit={(event) => void addBranch(event)}>
          <div className="form-grid">
            <label>
              Nom de l’établissement
              <input
                required
                minLength={2}
                maxLength={120}
                value={branchName}
                onChange={(event) => setBranchName(event.target.value)}
              />
            </label>
            <label>
              Activité (facultatif)
              <select
                value={branchType}
                onChange={(event) => setBranchType(event.target.value as BusinessType | '')}
              >
                <option value="">Utiliser l’activité de l’entreprise</option>
                {BUSINESS_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {BUSINESS_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button type="submit" className="primary-button" disabled={saving}>
            Ajouter l’établissement
          </button>
        </form>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Nom</th>
                <th>Activité</th>
                <th>Identifiant</th>
              </tr>
            </thead>
            <tbody>
              {branches.map((branch) => (
                <tr key={branch.id}>
                  <td>{branch.name}</td>
                  <td>
                    {branch.businessType
                      ? BUSINESS_TYPE_LABELS[branch.businessType]
                      : 'Activité de l’entreprise'}
                  </td>
                  <td className="cell-muted">{branch.id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Rôles et permissions</h2>
            <p className="muted">Rôles configurés pour l’entreprise et permissions enregistrées.</p>
          </div>
        </div>
        <div className="dashboard-grid">
          {roles.map((role) => (
            <article className="metric-card" key={role.id}>
              <strong>{STAFF_ROLE_LABELS[role.code as StaffRoleCode] ?? role.name}</strong>
              <small>
                {role.userCount} utilisateur(s) · {role.code}
              </small>
              <p>{role.description ?? 'Rôle d’accès de l’entreprise.'}</p>
              <div className="filter-tabs">
                {role.permissions.map((permission) => (
                  <span className="status-pill" key={permission.id}>
                    {permission.code}
                  </span>
                ))}
              </div>
            </article>
          ))}
        </div>
        <h3>Catalogue des permissions</h3>
        <div className="filter-tabs">
          {permissions.map((permission) => (
            <span className="status-pill" key={permission.id}>
              {permission.code}
            </span>
          ))}
          {!permissions.length ? (
            <span className="muted">Aucune permission enregistrée.</span>
          ) : null}
        </div>
      </section>
    </BackofficeLayout>
  );
}
