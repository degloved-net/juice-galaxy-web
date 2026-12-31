using System;
using System.Runtime.InteropServices;
using UnityEngine;

public class WebFilePicker : MonoBehaviour
{
	private static WebFilePicker self;
	private Action<string[]> callback;

#if UNITY_WEBGL && !UNITY_EDITOR
	[DllImport("__Internal")] private static extern void JGPickFile(string receiver, string directory, string accept);
#else
	private static void JGPickFile(string receiver, string directory, string accept) => self.OnPicked("");
#endif

	public static void Open(Action<string[]> callback)
	{
		Open(Application.persistentDataPath + "/skins", "image/png,image/jpeg", callback);
	}

	public static void Open(string directory, string accept, Action<string[]> callback)
	{
		if (self == null)
		{
			self = new GameObject("WebFilePicker").AddComponent<WebFilePicker>();
			DontDestroyOnLoad(self.gameObject);
		}
		self.callback = callback;
		JGPickFile(self.gameObject.name, directory, accept);
	}

	public void OnPicked(string path)
	{
		if (path.Length > 0)
		{
			Action<string[]> picked = callback;
			callback = null;
			picked?.Invoke(new[] { path });
		}
	}
}
