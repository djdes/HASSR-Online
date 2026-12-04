/** «Ссылка недействительна» — для `/kp/<токен>` и `/kp/c/<токен>` (подпись не сошлась или КП удалено). */
export function ProposalInvalidLink() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f4f5fb] px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-[#ececf4] bg-white p-8 text-center shadow-[0_20px_60px_-30px_rgba(11,16,36,0.2)]">
        <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-[#fff4f2] text-2xl text-[#a13a32]">!</div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[#0b1024]">Ссылка недействительна</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-[#6f7282]">
          Ссылка на предложение повреждена или скопирована не полностью. Попросите отправителя прислать её ещё раз
          или откройте{" "}
          <a href="https://wesetup.ru" className="text-[#3848c7] underline underline-offset-2">
            wesetup.ru
          </a>
          .
        </p>
      </div>
    </main>
  );
}
