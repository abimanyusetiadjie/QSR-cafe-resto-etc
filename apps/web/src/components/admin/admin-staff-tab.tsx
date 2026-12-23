import { useState } from "react";
import { KeyRound, Plus, ShieldCheck, UserPlus, Users } from "lucide-react";
import {
  ApiClientError,
  createAdminStaff,
  updateAdminStaff,
} from "@/lib/api";
import type {
  FoodcourtVendor,
  KitchenStation,
  StaffMember,
} from "@/lib/schemas";

interface AdminStaffTabProps {
  outletId: string;
  accessToken: string;
  actorRole: string;
  actorUserId: string;
  staff: StaffMember[];
  stations: KitchenStation[];
  vendors: FoodcourtVendor[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

type StaffRoleOption = "owner" | "manager" | "cashier" | "kitchen" | "vendor" | "waiter";

export function AdminStaffTab({
  outletId,
  accessToken,
  actorRole,
  actorUserId,
  staff,
  stations,
  vendors,
  onRefresh,
  onToast,
}: AdminStaffTabProps) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<StaffRoleOption>("cashier");
  const [stationId, setStationId] = useState("");
  const [vendorId, setVendorId] = useState(vendors[0]?.id ?? "");
  const [managerPin, setManagerPin] = useState("");
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<StaffRoleOption>("cashier");
  const [editStationId, setEditStationId] = useState("");
  const [editVendorId, setEditVendorId] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState("");
  const [editPin, setEditPin] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stationNameById = new Map(stations.map((s) => [s.id, s.name]));
  const vendorNameById = new Map(vendors.map((v) => [v.id, v.name]));

  async function handleCreateStaff(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (role === "vendor" && !vendorId) {
      setErrorMsg("Pilih booth tenant Food Court untuk akun vendor.");
      return;
    }
    setCreating(true);
    try {
      await createAdminStaff(outletId, accessToken, {
        full_name: fullName.trim(),
        email: email.trim(),
        password,
        role,
        assigned_station_id: role === "kitchen" && stationId ? stationId : null,
        vendor_id: role === "vendor" && vendorId ? vendorId : null,
        manager_pin:
          (role === "manager" || role === "owner") && managerPin.trim()
            ? managerPin.trim()
            : undefined,
      });
      setFullName("");
      setEmail("");
      setPassword("");
      setManagerPin("");
      setStationId("");
      await onRefresh();
      onToast("Akun staf baru berhasil dibuat.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuat akun staf."
      );
    } finally {
      setCreating(false);
    }
  }

  function startEdit(member: StaffMember) {
    setEditingId(member.id);
    setEditName(member.full_name);
    const validRole: StaffRoleOption =
      member.role === "owner" ||
      member.role === "manager" ||
      member.role === "kitchen" ||
      member.role === "vendor" ||
      member.role === "waiter"
        ? member.role
        : "cashier";
    setEditRole(validRole);
    setEditStationId(member.assigned_station_id ?? "");
    setEditVendorId(member.vendor_id ?? vendors[0]?.id ?? "");
    setEditActive(member.is_active);
    setEditPassword("");
    setEditPin("");
    setErrorMsg(null);
  }

  async function handleSaveEdit(memberId: string) {
    setSavingEdit(true);
    setErrorMsg(null);
    try {
      await updateAdminStaff(outletId, memberId, accessToken, {
        full_name: editName.trim(),
        role: editRole,
        assigned_station_id:
          editRole === "kitchen" && editStationId ? editStationId : null,
        vendor_id: editRole === "vendor" && editVendorId ? editVendorId : null,
        is_active: editActive,
        new_password: editPassword.trim() ? editPassword : undefined,
        new_manager_pin: editPin.trim() ? editPin.trim() : undefined,
      });
      setEditingId(null);
      await onRefresh();
      onToast("Data staf & keamanan PIN diperbarui.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menyimpan perubahan staf."
      );
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <div className="space-y-5">
      {errorMsg ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {errorMsg}
        </div>
      ) : null}

      {/* Add Staff Form */}
      <form
        onSubmit={(e) => void handleCreateStaff(e)}
        className="space-y-4 rounded-xl border border-border-subtle bg-white p-5"
      >
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <UserPlus className="h-4 w-4 text-orange-600" />
            <span>Tambah Akun Staf Outlet</span>
          </h2>
          <p className="text-xs text-text-secondary">
            Atur kasir, koki KDS, atau manajer beserta PIN Void 6 digit secara mandiri.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="block text-xs font-bold text-text-secondary">
              Nama Lengkap
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Contoh: Dita Kasir"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block text-xs font-bold text-text-secondary">Email Login</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="dita@outlet.id"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Password (min 8)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="********"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">Peran (Role)</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as StaffRoleOption)}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-bold text-text-primary"
            >
              <option value="cashier">Kasir (POS)</option>
              <option value="waiter">Pramusaji / Runner (/waiter)</option>
              <option value="kitchen">Dapur (KDS)</option>
              <option value="manager">Manager (Admin + PIN)</option>
              {vendors.length > 0 ? (
                <option value="vendor">Tenant Booth (Food Court)</option>
              ) : null}
              {actorRole !== "manager" ? (
                <option value="owner">Owner</option>
              ) : null}
            </select>
          </div>

          {role === "vendor" ? (
            <div className="lg:col-span-2">
              <label className="block text-xs font-bold text-text-secondary">
                Booth Tenant Food Court
              </label>
              <select
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
              >
                <option value="">-- Pilih Booth --</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({(v.commission_bps / 100).toFixed(1)}%)
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {role === "kitchen" ? (
            <div className="lg:col-span-2">
              <label className="block text-xs font-bold text-text-secondary">
                Stasiun Dapur KDS
              </label>
              <select
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
              >
                <option value="">-- Semua Stasiun --</option>
                {stations.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {role === "manager" || role === "owner" ? (
            <div className="lg:col-span-2">
              <label className="block text-xs font-bold text-text-secondary">
                Manager Void PIN (6 digit angka)
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, ""))}
                placeholder="123456"
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tracking-widest text-text-primary"
              />
            </div>
          ) : null}

          <div className="flex items-end lg:col-span-2">
            <button
              type="submit"
              disabled={creating}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
            >
              <Plus className="h-4 w-4" />
              <span>{creating ? "Menyimpan..." : "Buat Akun Staf"}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Staff Directory */}
      <div className="rounded-xl border border-border-subtle bg-white p-5">
        <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
          <Users className="h-4 w-4" />
          <span>Daftar Akun Staf Outlet ({staff.length})</span>
        </h3>

        <div className="mt-3 divide-y divide-border-subtle/70">
          {staff.map((m) => {
            const isEditing = editingId === m.id;
            const lockedForManager = actorRole === "manager" && m.role === "owner";

            return (
              <div key={m.id} className="py-3.5">
                {!isEditing ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-text-primary">
                          {m.full_name}
                        </span>
                        <span className="rounded bg-brand-primary px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-white">
                          {m.role}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                            m.is_active
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-red-100 text-red-700"
                          }`}
                        >
                          {m.is_active ? "AKTIF" : "NONAKTIF"}
                        </span>
                        {m.has_manager_pin ? (
                          <span className="inline-flex items-center gap-1 rounded bg-orange-50 px-2 py-0.5 text-[11px] font-bold text-orange-700">
                            <ShieldCheck className="h-3 w-3" /> PIN Void Aktif
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs text-text-secondary">
                        {m.email}
                        {m.assigned_station_id && stationNameById.get(m.assigned_station_id)
                          ? ` • Stasiun: ${stationNameById.get(m.assigned_station_id)}`
                          : ""}
                        {m.vendor_id && vendorNameById.get(m.vendor_id)
                          ? ` • Booth: ${vendorNameById.get(m.vendor_id)}`
                          : ""}
                      </p>
                    </div>

                    {!lockedForManager ? (
                      <button
                        type="button"
                        onClick={() => startEdit(m)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-3.5 text-xs font-bold text-text-primary hover:bg-surface-tonal"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>Edit / Reset PIN</span>
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-border-subtle bg-canvas p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          Nama Lengkap
                        </label>
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-text-secondary">Peran</label>
                        <select
                          value={editRole}
                          onChange={(e) =>
                            setEditRole(e.target.value as StaffRoleOption)
                          }
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
                        >
                          <option value="cashier">Kasir</option>
                          <option value="waiter">Pramusaji (/waiter)</option>
                          <option value="kitchen">Dapur</option>
                          <option value="manager">Manager</option>
                          {vendors.length > 0 ? (
                            <option value="vendor">Tenant Booth</option>
                          ) : null}
                          {actorRole !== "manager" ? (
                            <option value="owner">Owner</option>
                          ) : null}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          Password Baru (Opsional)
                        </label>
                        <input
                          type="password"
                          value={editPassword}
                          onChange={(e) => setEditPassword(e.target.value)}
                          placeholder="Kosongkan jika tetap"
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs text-text-primary"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          Reset PIN Void 6 Digit
                        </label>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={6}
                          value={editPin}
                          onChange={(e) =>
                            setEditPin(e.target.value.replace(/\D/g, ""))
                          }
                          placeholder="Kosongkan jika tetap"
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 font-mono text-xs font-bold tracking-widest text-text-primary"
                        />
                      </div>

                      <div className="flex items-end">
                        <label className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-border-subtle bg-white px-3 text-xs font-bold text-text-primary">
                          <input
                            type="checkbox"
                            disabled={actorUserId === m.id}
                            checked={editActive}
                            onChange={(e) => setEditActive(e.target.checked)}
                            className="h-4 w-4 accent-zinc-900"
                          />
                          <span>Akun Aktif</span>
                        </label>
                      </div>
                    </div>

                    {editRole === "kitchen" ? (
                      <div className="max-w-xs">
                        <label className="block text-xs font-bold text-text-secondary">
                          Stasiun Dapur
                        </label>
                        <select
                          value={editStationId}
                          onChange={(e) => setEditStationId(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
                        >
                          <option value="">-- Semua Stasiun --</option>
                          {stations.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}

                    {editRole === "vendor" ? (
                      <div className="max-w-xs">
                        <label className="block text-xs font-bold text-text-secondary">
                          Booth Tenant Food Court
                        </label>
                        <select
                          value={editVendorId}
                          onChange={(e) => setEditVendorId(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
                        >
                          <option value="">-- Pilih Booth --</option>
                          {vendors.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="min-h-10 rounded-lg border border-border-subtle bg-white px-4 text-xs font-bold text-text-secondary"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void handleSaveEdit(m.id)}
                        className="min-h-10 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
                      >
                        {savingEdit ? "Menyimpan..." : "Simpan Perubahan"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
