export type Person = { id: string; name: string; avatar: string }
export type Device = Person & { root: string; sign: string; box: string; label: string; cert: string }
export type Identity = { device: Device; rootSecret: string; signSecret: string; boxSecret: string }
export type Split = "equal" | "exact" | "percent" | "shares"
export type Parts = Record<string, number>
export type Expense = {
  title: string; category: string; date: string; currency: string; amount: number
  paid: Parts; owed: Parts; split: Split; weights: Parts
  receipt?: string; repeat?: "weekly" | "monthly"; occurrence?: string
}
export type Payment = { from: string; to: string; amount: number; currency: string; date: string }
export type Money =
  | { type: "ExpenseCreated"; expense: Expense }
  | { type: "ExpenseEdited"; target: string; expense: Expense }
  | { type: "ExpenseVoided" | "SettlementReversed"; target: string }
  | { type: "SettlementRecorded"; payment: Payment }
export type Control =
  | { type: "GroupCreated"; name: string; currency: string; founder: Device; seed: string }
  | { type: "MemberJoined"; member: Device; invitation: string; request: string }
  | { type: "MemberRemoved" | "OwnershipTransferred"; member: string }
  | { type: "RoleChanged"; member: string; role: "admin" | "member" | "viewer" }
  | { type: "DeviceAdded"; device: Device }
  | { type: "DeviceRevoked"; sign: string }
  | { type: "GroupSettingsChanged"; name: string; currency: string }
  | { type: "InvitationRevoked"; invitation: string }
  | { type: "KeysRotated" }
export type Entry<P = Money | Control> = {
  v: 1; id: string; group: string; actor: string; device: string; time: number; parents: string[]
  seq: number; payload: P; sig: string; keys?: Record<string,string>; cut?: string[]
}
export type Transfer = { from: string; to: string; currency: string; amount: number }
export type Book = {
  expenses: {id: string; expense: Expense; actor: string}[]
  payments: {id: string; payment: Payment; actor: string}[]
  balances: Record<string, Parts> // currency -> user -> positive if owed
  transfers: Transfer[]
  warnings: string[]
}
export type EditorProps = {
  people: Person[]; me: string; currency: string; original?: Expense
  payment?: Partial<Payment>; onSave: (payload: Money) => Promise<void>; target?: string
}
