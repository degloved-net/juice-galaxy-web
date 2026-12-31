using System;

namespace SFB
{
	public class StandaloneFileBrowserLinux : IStandaloneFileBrowser
	{
		public void OpenFilePanelAsync(string title, string directory, ExtensionFilter[] extensions, bool multiselect, Action<string[]> cb) => WebFilePicker.Open(cb);

		public string[] OpenFilePanel(string title, string directory, ExtensionFilter[] extensions, bool multiselect) => new string[0];
		public string[] OpenFolderPanel(string title, string directory, bool multiselect) => new string[0];
		public string SaveFilePanel(string title, string directory, string defaultName, ExtensionFilter[] extensions) => "";
		public void OpenFolderPanelAsync(string title, string directory, bool multiselect, Action<string[]> cb) => cb(new string[0]);
		public void SaveFilePanelAsync(string title, string directory, string defaultName, ExtensionFilter[] extensions, Action<string> cb) => cb("");
	}
}
