using System;

namespace Steamworks
{
	[Serializable]
	public struct AppId_t : IEquatable<AppId_t>
	{
		public uint m_AppId;
		public AppId_t(uint value) { m_AppId = value; }
		public override string ToString() => m_AppId.ToString();
		public override int GetHashCode() => m_AppId.GetHashCode();
		public override bool Equals(object other) => other is AppId_t id && Equals(id);
		public bool Equals(AppId_t other) => m_AppId == other.m_AppId;
		public static bool operator ==(AppId_t a, AppId_t b) => a.Equals(b);
		public static bool operator !=(AppId_t a, AppId_t b) => !a.Equals(b);
	}

	public enum EOverlayToStoreFlag { k_EOverlayToStoreFlag_None }

	public static class SteamApps
	{
		public static int GetDLCCount() => 0;
		public static bool BIsDlcInstalled(AppId_t id) => false;
		public static bool BGetDLCDataByIndex(int index, out AppId_t id, out bool available, out string name, int nameSize)
		{
			id = default; available = false; name = null;
			return false;
		}
		public static uint GetAppInstallDir(AppId_t id, out string folder, uint size)
		{
			folder = null;
			return 0;
		}
	}

	public static class SteamFriends
	{
		public static void ActivateGameOverlayToStore(AppId_t id, EOverlayToStoreFlag flag) { }
	}

	public static class SteamUserStats
	{
		public static bool SetAchievement(string name) => false;
		public static bool ClearAchievement(string name) => false;
		public static bool StoreStats() => false;
	}
}
