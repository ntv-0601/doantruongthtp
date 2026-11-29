/* =====================================================================
   dt-auth.js — ĐĂNG NHẬP, ĐỔI MẬT KHẨU LẦN ĐẦU & CẤP LẠI MẬT KHẨU
   ===================================================================== */
(function () {
  "use strict";

  const DUOI_EMAIL = "@doantruong.local";
  const VAI_TRO_HOP_LE = ["admin", "codo", "bithu", "gvcn", "member"];

  const emailCua = (tenTk) => String(tenTk || "").trim().toLowerCase() + DUOI_EMAIL;
  const tenHopLe = (tenTk) => /^[a-z0-9_.-]{3,32}$/.test(tenTk);

  function loiTiengViet(err) {
    const ma = (err && err.code) || "";
    const bang = {
      "auth/invalid-credential": "Sai tên tài khoản hoặc mật khẩu.",
      "auth/wrong-password": "Mật khẩu cũ không chính xác.",
      "auth/user-not-found": "Không tìm thấy tài khoản này.",
      "auth/invalid-email": "Tên tài khoản chỉ gồm chữ thường, số, dấu _ . -",
      "auth/too-many-requests": "Thao tác sai quá nhiều lần. Đợi vài phút rồi thử lại.",
      "auth/email-already-in-use": "Tên tài khoản này đã tồn tại.",
      "auth/weak-password": "Mật khẩu mới cần ít nhất 6 ký tự.",
      "auth/requires-recent-login": "Phiên đăng nhập đã lâu, vui lòng đăng xuất và đăng nhập lại trước khi đổi mật khẩu.",
      "auth/network-request-failed": "Mất kết nối mạng.",
      "permission-denied": "Bạn không có quyền thực hiện thao tác này.",
    };
    return bang[ma] || (err && err.message ? err.message : "Có lỗi xảy ra: " + ma);
  }

  /* ---------------- ĐĂNG NHẬP & THEO DÕI PHIÊN ---------------- */

  async function layEmailDangNhap(ten) {
    try {
      const snap = await firebase.firestore().doc("authAlias/" + ten).get();
      if (snap.exists && snap.data().authEmail) return snap.data().authEmail;
    } catch (_) {}
    return emailCua(ten);
  }

  async function dangNhap(tenTk, matKhau) {
    const ten = String(tenTk || "").trim().toLowerCase();
    if (!tenHopLe(ten)) throw { code: "auth/invalid-email" };
    const email = await layEmailDangNhap(ten);
    await firebase.auth().signInWithEmailAndPassword(email, String(matKhau || ""));
  }

  function dangXuat() {
    return firebase.auth().signOut();
  }

  function theoDoiPhien(khiDoi) {
    firebase.auth().onAuthStateChanged(async (nguoiDung) => {
      if (!nguoiDung) { khiDoi(null); return; }
      try {
        const db = firebase.firestore();
        let snap = await db.doc("users/" + nguoiDung.uid).get();

        // Nếu tài khoản vừa được Admin cấp lại mật khẩu qua authAlias, liên kết về hồ sơ gốc
        if (!snap.exists && nguoiDung.email) {
          const tenTuEmail = nguoiDung.email.split("@")[0].split(".r")[0];
          const aliasSnap = await db.doc("authAlias/" + tenTuEmail).get();
          if (aliasSnap.exists && aliasSnap.data().hoSoUid) {
            snap = await db.doc("users/" + aliasSnap.data().hoSoUid).get();
          }
        }

        if (!snap.exists) {
          DT.toast("Tài khoản chưa có hồ sơ. Nhờ Ban Chấp hành kiểm tra.");
          await dangXuat();
          return;
        }
        const hs = Object.assign({ id: snap.id, authUid: nguoiDung.uid }, snap.data());
        if (hs.khoa) {
          DT.toast("Tài khoản đang bị khóa. Liên hệ Ban Chấp hành.");
          await dangXuat();
          return;
        }
        khiDoi(hs);
      } catch (e) {
        DT.toast(loiTiengViet(e));
        khiDoi(null);
      }
    });
  }

  /* ---------------- LUỒNG 1: ĐỔI MẬT KHẨU LẦN ĐẦU ---------------- */

  async function doiMatKhauLanDau(hoSoId, matKhauMoi, xacNhanMk) {
    const mk = String(matKhauMoi || "");
    if (mk.length < 6) throw { code: "auth/weak-password" };
    if (mk !== String(xacNhanMk || "")) throw { message: "Mật khẩu xác nhận không khớp." };

    const user = firebase.auth().currentUser;
    if (!user) throw { message: "Phiên đăng nhập đã hết hạn." };

    await user.updatePassword(mk);
    await DT.db.doc("users/" + hoSoId).update({ doiMatKhauLanDau: false });
  }

  // Chỉ dành cho tài khoản Admin nếu muốn bỏ qua bước đổi mật khẩu lần đầu
  async function boQuaDoiMatKhauLanDau(hoSoId) {
    await DT.db.doc("users/" + hoSoId).update({ doiMatKhauLanDau: false });
  }

  /* ---------------- LUỒNG 2: ĐỔI MẬT KHẨU CHỦ ĐỘNG (CÓ MK CŨ) ---------------- */

  async function doiMatKhauChuDong(matKhauCu, matKhauMoi, xacNhanMk) {
    const cu = String(matKhauCu || "");
    const moi = String(matKhauMoi || "");
    if (!cu) throw { message: "Vui lòng nhập mật khẩu cũ." };
    if (moi.length < 6) throw { code: "auth/weak-password" };
    if (moi === cu) throw { message: "Mật khẩu mới không được trùng với mật khẩu cũ." };
    if (moi !== String(xacNhanMk || "")) throw { message: "Mật khẩu mới nhập lại không khớp." };

    const user = firebase.auth().currentUser;
    if (!user || !user.email) throw { message: "Bạn chưa đăng nhập." };

    // Xác thực lại mật khẩu cũ trên máy chủ Firebase
    const cred = firebase.auth.EmailAuthProvider.credential(user.email, cu);
    await user.reauthenticateWithCredential(cred);

    // Đúng mật khẩu cũ mới cho phép cập nhật mật khẩu mới
    await user.updatePassword(moi);
  }

  /* ---------------- LUỒNG 3: QUÊN MẬT KHẨU & ADMIN CẤP LẠI ---------------- */

  async function guiYeuCauQuenMatKhau({ username, hoTen, lop }) {
    const ten = String(username || "").trim().toLowerCase();
    const tenDayDu = String(hoTen || "").trim();
    const tenLop = String(lop || "").trim().toUpperCase();

    if (!tenHopLe(ten)) throw { message: "Tên đăng nhập không hợp lệ (3-32 ký tự chữ thường, số, _ . -)." };
    if (tenDayDu.length < 2) throw { message: "Vui lòng nhập họ và tên để Admin xác minh." };

    await DT.db.collection("quenMatKhau").add({
      username: ten,
      hoTen: tenDayDu,
      lop: tenLop,
      trangThai: "cho",
      taoLuc: firebase.firestore.FieldValue.serverTimestamp(),
    });
  }

  function matKhauNgauNhien() {
    const kyTu = "abcdefghjkmnpqrstuvwxyz23456789";
    let s = "";
    const a = new Uint32Array(8);
    crypto.getRandomValues(a);
    a.forEach((x) => (s += kyTu[x % kyTu.length]));
    return s;
  }

  // Admin cấp lại mật khẩu mới cho tài khoản (tự động bật lại doiMatKhauLanDau = true)
  async function adminCapLaiMatKhau(userDoc, reqId, matKhauTuyChon) {
    if (!userDoc || !userDoc.username) throw { message: "Không tìm thấy hồ sơ tài khoản này trong hệ thống." };
    const ten = String(userDoc.username).trim().toLowerCase();
    const mkTam = matKhauTuyChon && String(matKhauTuyChon).trim().length >= 6
      ? String(matKhauTuyChon).trim()
      : matKhauNgauNhien();

    // Tạo thông tin đăng nhập mới trên Auth phụ để không làm Admin bị đăng xuất
    const authPhu = layAppPhu().auth();
    const emailMoi = `${ten}.r${Date.now().toString(36)}${DUOI_EMAIL}`;
    const kq = await authPhu.createUserWithEmailAndPassword(emailMoi, mkTam);
    await authPhu.signOut();

    const nowIso = new Date().toISOString();
    // Cập nhật bảng ánh xạ đăng nhập
    await DT.db.doc("authAlias/" + ten).set({
      authEmail: emailMoi,
      hoSoUid: userDoc.id,
      authUidMoi: kq.user.uid,
      capNhatLuc: nowIso,
    });

    // Bắt buộc người dùng đổi mật khẩu ngay ở lần đăng nhập kế tiếp
    await DT.db.doc("users/" + userDoc.id).update({
      doiMatKhauLanDau: true,
      capLaiLuc: nowIso,
    });

    // Đánh dấu yêu cầu quên mật khẩu đã được xử lý (nếu bấm từ danh sách thông báo)
    if (reqId) {
      await DT.db.doc("quenMatKhau/" + reqId).update({
        trangThai: "da_cap",
        xuLyLuc: nowIso,
        xuLyBoi: DT.S.me || "admin",
      });
    }

    return { username: ten, matKhauTam: mkTam };
  }

  async function tuChoiYeuCauQuenMatKhau(reqId) {
    await DT.db.doc("quenMatKhau/" + reqId).update({
      trangThai: "tu_choi",
      xuLyLuc: new Date().toISOString(),
      xuLyBoi: DT.S.me || "admin",
    });
  }

  /* ---------------- TẠO TÀI KHOẢN & MIGRATION DATABASE ---------------- */

  let appPhu = null;
  function layAppPhu() {
    if (!appPhu) appPhu = firebase.initializeApp(DT.firebaseConfig, "tao-tai-khoan");
    return appPhu;
  }

  async function taoTaiKhoan(tk) {
    const ten = String(tk.username || "").trim().toLowerCase();
    const role = VAI_TRO_HOP_LE.includes(tk.role) ? tk.role : "member";
    const lop = String(tk.lop || "").trim().toUpperCase();
    if (!tenHopLe(ten)) throw { code: "auth/invalid-email" };
    if (String(tk.password || "").length < 6) throw { code: "auth/weak-password" };
    if ((role === "bithu" || role === "gvcn") && !lop) throw { message: "Bí thư và GVCN phải có lớp." };

    const authPhu = layAppPhu().auth();
    const kq = await authPhu.createUserWithEmailAndPassword(emailCua(ten), tk.password);
    const uid = kq.user.uid;
    await authPhu.signOut();

    const hoSo = {
      username: ten,
      role,
      lop,
      hoTen: String(tk.hoTen || "").trim(),
      dongYNghienCuu: false,
      khoa: false,
      // Tài khoản thường bắt buộc đổi mật khẩu lần đầu; Admin mặc định false (hoặc tùy chọn)
      doiMatKhauLanDau: role !== "admin",
      taoLuc: new Date().toISOString(),
    };
    await DT.db.doc("users/" + uid).set(hoSo);
    if (role === "bithu" || role === "gvcn") {
      await DT.db.doc("vaitro/" + uid).set({ vaiTro: role, lop, hoTen: hoSo.hoTen, since: hoSo.taoLuc });
    }
    return uid;
  }

  // Hàm cập nhật dữ liệu hàng loạt trên Firestore cho các tài khoản cũ
  async function capNhatDatabaseMatKhau() {
    const snap = await DT.db.collection("users").get();
    let daCapNhat = 0;
    const batch = DT.db.batch();
    snap.forEach((doc) => {
      const d = doc.data();
      if (typeof d.doiMatKhauLanDau !== "boolean") {
        const laQuanTri = ["admin", "owner", "bch"].includes(d.role);
        batch.update(doc.ref, { doiMatKhauLanDau: !laQuanTri });
        daCapNhat++;
      }
    });
    if (daCapNhat > 0) await batch.commit();
    return { tong: snap.size, daCapNhat };
  }

  function chuanHoaVaiTro(chu) {
    const s = String(chu || "").toLowerCase();
    if (s.includes("admin") || s.includes("bch")) return "admin";
    if (s.includes("cờ đỏ") || s.includes("codo")) return "codo";
    if (s.includes("bí thư") || s.includes("bithu")) return "bithu";
    if (s.includes("giáo viên") || s.includes("gvcn")) return "gvcn";
    return "member";
  }

  async function taoTuExcel(cacDong, baoTienDo) {
    let ok = 0;
    const loi = [];
    for (let i = 0; i < cacDong.length; i++) {
      const r = cacDong[i] || [];
      const tk = {
        username: r[0],
        password: String(r[1] || "").trim(),
        role: chuanHoaVaiTro(r[2]),
        lop: String(r[3] || "").trim() === "-" ? "" : r[3],
        hoTen: r[4],
      };
      if (!tk.username) continue;
      try {
        await taoTaiKhoan(tk);
        ok++;
      } catch (e) {
        loi.push("Dòng " + (i + 2) + " (" + tk.username + "): " + loiTiengViet(e));
      }
      if (baoTienDo) baoTienDo(i + 1, cacDong.length);
    }
    return { ok, loi };
  }

  function datKhoa(uid, khoa) {
    return DT.db.doc("users/" + uid).update({ khoa: !!khoa });
  }

  function datDongY(uid, dongY) {
    return DT.db.doc("users/" + uid).update({ dongYNghienCuu: !!dongY });
  }

  window.DTAuth = {
    dangNhap,
    dangXuat,
    theoDoiPhien,
    doiMatKhauLanDau,
    boQuaDoiMatKhauLanDau,
    doiMatKhauChuDong,
    guiYeuCauQuenMatKhau,
    adminCapLaiMatKhau,
    tuChoiYeuCauQuenMatKhau,
    capNhatDatabaseMatKhau,
    taoTaiKhoan,
    taoTuExcel,
    datKhoa,
    datDongY,
    loiTiengViet,
    emailCua,
  };
})();
